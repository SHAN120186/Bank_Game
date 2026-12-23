import { decayAt, DOOR, QUEUE_SPOTS, seats, WINDOW_SPOT } from './build';
import { dayDate, dayPlan, fmtDate, type DayPlan } from './calendar';
import { generateDay, generateExam } from './clients';
import { Ledger, PRESETS, type LedgerSave } from './ledger';
import { fmtSum, notesTotal } from './money';
import { rateClient, reward, type ServeResult } from './rating';
import { OpSession, type Hint } from './session';
import type { GameState } from './state';
import type { Client } from './types';

export type EntryState = 'walking' | 'waiting' | 'window' | 'leaving' | 'gone';

export interface Entry {
  client: Client;
  state: EntryState;
  x: number;
  y: number;
  tx: number;
  ty: number;
  seated: boolean;
  seat: { x: number; y: number } | null;
  patienceLeft: number;
  wentRed: boolean;
  angry: boolean;
}

export type ShiftPhase = 'reception' | 'lunch' | 'exam' | 'over';

export interface Outcome {
  day: number;
  text: string;
  fund: number;
  score: number;
}

/** A working day in progress, stored after every client: a closed tab costs one client, not the whole day. */
export interface ShiftSave {
  day: number;
  ledger: LedgerSave;
  pending: Client[];
  exam: Client[];
  entries: Entry[];
  clock: number;
  phase: ShiftPhase;
  lunchDone: boolean;
  results: ServeResult[];
  outcomes: Outcome[];
  modifiers: number[];
  charge: number;
  cleanStreak: number;
  clearHeadToday: number;
  examResults: boolean[];
}

/** Plain data only; JSON works in every browser, structuredClone does not. */
function copy<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

const WALK = 1.6; // cells per real second
/** What the glasses get while the cashier eats. */
const LUNCH_CHARGE = 30;
/** Day 1 teaches the rings over the heads but nobody walks out, however slowly a beginner plays. */
const FIRST_DAY_DECAY = 0.3;

/** One working day: clock, queue, the client at the window, the visor charge. */
export class Shift {
  readonly plan: DayPlan;
  readonly st: GameState;
  ledger: Ledger;
  entries: Entry[] = [];
  private pending: Client[];
  private exam: Client[] = [];
  session: OpSession | null = null;
  clock: number; // minutes since 00:00
  phase: ShiftPhase = 'reception';
  lunchDone = false;
  results: ServeResult[] = [];
  outcomes: Outcome[] = [];
  modifiers: number[] = [];
  charge = 100;
  cleanStreak = 0;
  clearHeadToday = 0;
  paused = false;
  speed = 1;
  windowSeconds = 0;
  examResults: boolean[] = [];
  log: string[] = [];

  constructor(st: GameState, preset: keyof typeof PRESETS) {
    this.st = st;
    this.plan = dayPlan(st.day);
    this.ledger = new Ledger(PRESETS[preset].notes);
    this.pending = generateDay(st.day, st.seed);
    // follow-up clients for today come early in the day
    for (const f of st.followUps.filter((f) => f.day === st.day)) this.pending.push({ ...f.client, arriveAt: 20 });
    this.pending.sort((a, b) => a.arriveAt - b.arriveAt);
    this.pending.forEach((c, i) => (c.ticket = `К-${String(i + 1).padStart(3, '0')}`));
    if (this.plan.exam) this.exam = generateExam(st.seed);
    this.clock = this.plan.open;
  }

  save(): ShiftSave {
    return copy({
      day: this.st.day,
      ledger: this.ledger.save(),
      pending: this.pending,
      exam: this.exam,
      entries: this.entries,
      clock: this.clock,
      phase: this.phase,
      lunchDone: this.lunchDone,
      results: this.results,
      outcomes: this.outcomes,
      modifiers: this.modifiers,
      charge: this.charge,
      cleanStreak: this.cleanStreak,
      clearHeadToday: this.clearHeadToday,
      examResults: this.examResults,
    });
  }

  static restore(st: GameState, saved: ShiftSave): Shift {
    const s = copy(saved);
    const sh = new Shift(st, 'normal');
    sh.ledger = Ledger.restore(s.ledger);
    sh.pending = s.pending;
    sh.exam = s.exam;
    // whoever stood at the window goes back to the queue: an unfinished operation is not stored
    sh.entries = s.entries.map((e) => (e.state === 'window' ? { ...e, state: 'waiting' as const } : e));
    sh.clock = s.clock;
    sh.phase = s.phase;
    sh.lunchDone = s.lunchDone;
    sh.results = s.results;
    sh.outcomes = s.outcomes;
    sh.modifiers = s.modifiers;
    sh.charge = s.charge;
    sh.cleanStreak = s.cleanStreak;
    sh.clearHeadToday = s.clearHeadToday;
    sh.examResults = s.examResults;
    sh.restack();
    return sh;
  }

  get visorOn(): boolean {
    return this.plan.visor && this.st.visorFound;
  }

  get waiting(): Entry[] {
    return this.entries.filter((e) => e.state === 'waiting' || (e.state === 'walking' && e.tx !== DOOR[0]));
  }

  /** Who comes to the window when the player presses "Следующий": the one who came first, sitting or standing. */
  get next(): Entry | null {
    if (this.phase === 'exam') return null;
    return this.waiting.sort((a, b) => a.client.arriveAt - b.client.arriveAt)[0] ?? null;
  }

  get doorsClosed(): boolean {
    return this.clock >= this.plan.close;
  }

  /** Somebody will still come in today. */
  get moreToCome(): boolean {
    return this.pending.length > 0;
  }

  /** Real seconds; the clock runs 1 game minute per second during reception. */
  tick(dt: number): void {
    if (this.paused || this.phase === 'over' || this.phase === 'lunch') {
      this.moveAll(dt);
      return;
    }
    const step = dt * this.speed;
    if (this.phase === 'reception') {
      const lunchAt = 13 * 60;
      if (this.plan.lunch && !this.lunchDone && this.clock >= lunchAt && !this.session) {
        this.phase = 'lunch';
        return;
      }
      if (!this.doorsClosed) this.clock = Math.min(this.plan.close, this.clock + step);
      // arrivals
      while (this.pending.length && (this.pending[0]?.arriveAt ?? 1e9) + this.plan.open <= this.clock) {
        const c = this.pending.shift();
        if (c) this.arrive(c);
      }
      // patience (frozen after closing and while the memo is open)
      if (!this.doorsClosed) {
        for (const e of this.entries) {
          if (e.state !== 'waiting') continue;
          const k = decayAt(this.st.layout, Math.floor(e.x), Math.floor(e.y), e.seated, this.plan.terminal || this.st.terminalFixed) * (this.st.calm ? 0.5 : 1) * (this.st.day === 1 ? FIRST_DAY_DECAY : 1);
          e.patienceLeft -= step * k;
          if (e.patienceLeft < e.client.patience * 0.2) e.wentRed = true;
          if (e.patienceLeft <= 0 && !e.client.exam) this.leave(e);
        }
      }
      if (this.session) this.windowSeconds += dt;
      // end of reception
      if (this.doorsClosed && !this.pending.length && !this.waiting.length && !this.session) {
        this.speed = 1;
        if (this.exam.length) this.phase = 'exam';
        else this.phase = 'over';
        return;
      }
      // nothing to do: fast-forward to the next arrival, or to the closing time after the last client
      this.speed = this.session || this.waiting.length ? 1 : this.pending.length ? 6 : 12;
    } else if (this.phase === 'exam') {
      if (this.session) this.windowSeconds += dt;
      if (!this.session && !this.exam.length && !this.waiting.length) this.phase = 'over';
    }
    this.moveAll(dt);
  }

  finishLunch(): void {
    if (this.phase !== 'lunch') return;
    this.lunchDone = true;
    this.clock = Math.max(this.clock, 14 * 60); // a long client may have eaten into the break: never turn the clock back
    this.charge += this.lunchCharge;
    this.phase = 'reception';
  }

  /** Nothing is charged above 100%. */
  get lunchCharge(): number {
    return Math.min(LUNCH_CHARGE, 100 - this.charge);
  }

  private arrive(c: Client): void {
    const e: Entry = { client: c, state: 'walking', x: DOOR[0], y: DOOR[1], tx: DOOR[0], ty: DOOR[1], seated: false, seat: null, patienceLeft: c.patience, wentRed: false, angry: false };
    this.entries.push(e);
    this.placeInHall(e);
    this.log.push(`${fmtClock(this.clock)} вошёл ${c.ticket}`);
  }

  /** Seat if a free visible seat exists, else a queue spot. */
  private placeInHall(e: Entry): void {
    const taken = new Set(this.entries.filter((o) => o !== e && o.seat && o.state !== 'gone' && o.state !== 'leaving').map((o) => `${o.seat?.x},${o.seat?.y}`));
    const free = seats(this.st.layout).filter((s) => s.visible && !taken.has(`${s.x},${s.y}`));
    if (free.length && !e.client.exam) {
      free.sort((a, b) => Math.hypot(a.x - 6, a.y) - Math.hypot(b.x - 6, b.y));
      const s = free[0];
      if (s) {
        e.seat = { x: s.x, y: s.y };
        e.seated = true;
        e.tx = s.x + 0.5;
        e.ty = s.y + 0.5;
        return;
      }
    }
    this.restack();
  }

  /** Standing clients fill queue spots in arrival order. */
  private restack(): void {
    let i = 0;
    for (const e of this.entries) {
      if (e.seated || (e.state !== 'waiting' && e.state !== 'walking') || e.tx === DOOR[0] + 0.01) continue;
      const spot = QUEUE_SPOTS[Math.min(i, QUEUE_SPOTS.length - 1)] ?? [6, 6];
      e.tx = spot[0] + 0.5;
      e.ty = spot[1] + 0.5;
      i++;
    }
  }

  private moveAll(dt: number): void {
    for (const e of this.entries) {
      const dx = e.tx - e.x;
      const dy = e.ty - e.y;
      const d = Math.hypot(dx, dy);
      const sp = WALK * (e.client.person.face.age === 2 ? 0.7 : 1) * dt * Math.max(1, this.speed / 2);
      if (d <= sp) {
        e.x = e.tx;
        e.y = e.ty;
        if (e.state === 'walking') e.state = 'waiting';
        if (e.state === 'leaving') e.state = 'gone';
      } else {
        e.x += (dx / d) * sp;
        e.y += (dy / d) * sp;
      }
    }
  }

  private leave(e: Entry): void {
    e.state = 'leaving';
    e.angry = true;
    e.seat = null;
    e.tx = DOOR[0] + 0.01;
    e.ty = DOOR[1] + 0.6;
    this.results.push({ clientId: e.client.id, ticket: e.client.ticket, op: e.client.op, stars: 1, income: 0, xp: 0, reasons: ['ушёл, не дождавшись'], clean: false, left: true });
    this.log.push(`${fmtClock(this.clock)} ушёл ${e.client.ticket}`);
    this.restack();
  }

  /** "Следующий": call the first waiting client (or the next exam situation). */
  callNext(): boolean {
    if (this.session) return false;
    if (this.phase === 'exam') {
      const c = this.exam.shift();
      if (!c) return false;
      const e: Entry = { client: c, state: 'window', x: WINDOW_SPOT[0] + 0.5, y: WINDOW_SPOT[1] + 0.5, tx: WINDOW_SPOT[0] + 0.5, ty: WINDOW_SPOT[1] + 0.5, seated: false, seat: null, patienceLeft: c.patience, wentRed: false, angry: false };
      this.entries.push(e);
      this.startSession(e);
      return true;
    }
    const e = this.next;
    if (!e) return false;
    e.state = 'window';
    e.seat = null;
    e.seated = false;
    e.tx = WINDOW_SPOT[0] + 0.5;
    e.ty = WINDOW_SPOT[1] + 0.5;
    this.startSession(e);
    this.restack();
    return true;
  }

  private startSession(e: Entry): void {
    this.windowSeconds = 0;
    // the exam has a training drawer: its mistakes must not empty the real one
    const ledger = e.client.exam ? new Ledger(PRESETS.normal.notes) : this.ledger;
    this.session = new OpSession(e.client, ledger, this.st.day, () => this.clock);
  }

  get current(): Entry | null {
    return this.entries.find((e) => e.state === 'window') ?? null;
  }

  /** What a hint costs right now; 0 when this step is already paid for. */
  hintCost(): number {
    const s = this.session;
    return s && s.hintRev !== s.rev ? (s.hint()?.cost ?? 0) : 0;
  }

  useHint(): Hint | null {
    const s = this.session;
    const h = this.visorOn ? s?.hint() : null;
    const cost = this.hintCost();
    if (!s || !h || this.charge < cost) return null;
    this.charge -= cost;
    s.hintRev = s.rev;
    s.visorUsed = true;
    return h;
  }

  /** Close the finished session: rating, rewards, hidden consequences. */
  completeSession(): ServeResult | null {
    const s = this.session;
    const e = this.current;
    if (!s || !s.done || !e) return null;
    const c = s.client;
    const { stars, reasons } = rateClient({
      op: c.op,
      seconds: this.windowSeconds,
      clientNoticedError: s.noticed,
      offended: s.offended,
      wentRed: e.wentRed,
      answeredInLang: s.answeredInLang,
      normActive: !this.st.calm,
      strict: c.strict,
    });
    if (c.exam) return this.completeExam(s, e, stars);
    const big = c.data.kind === 'withdraw' && c.data.amount >= 10000000;
    // a refusal by the rule is work done right: it is paid like the operation itself, or breaking the rule would pay better
    const { income, xp: base } = reward(c.op, stars, big);
    let xp = base;
    if (s.prefMet) xp += 10;
    if (!s.visorUsed) xp = Math.round(xp * 1.1);
    const clean = !s.noticed && !s.offended && !s.visorUsed;
    if (clean) {
      this.cleanStreak++;
      if (this.cleanStreak % 3 === 0 && this.clearHeadToday < 15 && this.visorOn) {
        this.charge = Math.min(100, this.charge + 5);
        this.clearHeadToday += 5;
      }
    } else this.cleanStreak = 0;
    const r: ServeResult = { clientId: c.id, ticket: c.ticket, op: c.op, stars, income, xp, reasons, clean, inLang: s.answeredInLang, ...(s.refused ? { refused: true } : {}) };
    this.results.push(r);
    this.registerHidden(s);
    this.seeOff(e);
    return r;
  }

  /** The exam only counts right answers: no income, no consequences. */
  private completeExam(s: OpSession, e: Entry, stars: number): ServeResult {
    this.examResults.push(s.flawless);
    this.seeOff(e);
    return { clientId: s.client.id, ticket: s.client.ticket, op: s.client.op, stars, income: 0, xp: 0, reasons: [], clean: s.flawless, ...(s.refused ? { refused: true } : {}) };
  }

  private seeOff(e: Entry): void {
    e.state = 'leaving';
    e.tx = DOOR[0] + 0.01;
    e.ty = DOOR[1] + 0.6;
    this.session = null;
  }

  private registerHidden(s: OpSession): void {
    const c = s.client;
    const d = c.data;
    for (const h of s.hidden) {
      if (h === 'wrongPerson' && d.kind === 'withdraw') {
        // how much the fund really loses is known (and said) on the day: it may hold less
        this.outcomes.push({ day: this.st.day + 1, text: `Деньги со счёта (${d.record.name}) отдали чужому человеку. Банк вернул владельцу ${fmtSum(d.amount)}.`, fund: -Math.min(d.amount, 2000000), score: -0.3 });
      }
      if (h === 'expiredServed') {
        this.outcomes.push({ day: this.st.day + 1, text: `Проверка заметила: ${c.ticket} — документ действовал до ${d.kind === 'withdraw' ? d.doc.expires : ''}, а деньги выдали ${fmtDate(dayDate(this.st.day))}. Просят внимательнее смотреть на срок.`, fund: 0, score: -0.2 });
      }
      if (h === 'wrongAccount' && d.kind === 'utility') {
        this.st.followUps.push({
          day: this.st.day + 2,
          client: {
            ...c,
            id: `${c.id}-back`,
            op: 'complaint',
            data: { kind: 'complaint', refDay: this.st.day, refAccount: d.account, typedAccount: s.typedAccount, amount: d.amount },
            arriveAt: 20,
          },
        });
      }
    }
  }

  /** Bookkeeping summary for the evening reconciliation. */
  drawerSummary(): { start: number; expected: number; actual: number; diff: number } {
    return { start: this.ledger.start, expected: this.ledger.expected(), actual: notesTotal(this.ledger.drawer), diff: this.ledger.diff() };
  }
}

export function fmtClock(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.floor(min % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
