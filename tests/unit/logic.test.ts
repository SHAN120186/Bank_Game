import { describe, expect, it } from 'vitest';
import { canPlace, cozyAt, decayAt, seats, startLayout } from '../../src/game/build';
import { dayPlan, LAST_DAY, USD_BUY, USD_SELL } from '../../src/game/calendar';
import { generateDay, generateExam } from '../../src/game/clients';
import { closeDay, morningOutcomes, nextDay } from '../../src/game/day';
import { fingerprints, Ledger, MAX_PAYOUT_NOTES, PRESETS } from '../../src/game/ledger';
import { countNotes, DENOMS, fmt, notesTotal, roundPayout, splitAmount } from '../../src/game/money';
import { comparableTraits, impostor, randomFace, sameStable } from '../../src/game/people';
import { dayScore, nextStars, rateClient } from '../../src/game/rating';
import { Rng } from '../../src/game/rng';
import { OpSession } from '../../src/game/session';
import { Shift } from '../../src/game/shift';
import { load, newGame, save } from '../../src/game/state';
import type { Client } from '../../src/game/types';

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

/** What a player can really put on the tray: only notes that are in the drawer. */
function fromDrawer(s: OpSession, amount: number): Record<number, number> {
  const ledger = (s as unknown as { ledger: Ledger }).ledger;
  const notes = splitAmount(amount, DENOMS, ledger.drawer);
  if (!notes) throw new Error(`the drawer cannot pay ${amount}: ${JSON.stringify(ledger.drawer)}`);
  return notes as Record<number, number>;
}

/** Bring a session to the given step with right answers. */
function until(s: OpSession, t: string): void {
  for (let i = 0; i < 30 && !s.done && s.step.t !== t; i++) solve(s);
  expect(s.step.t).toBe(t);
}

function find(day: number, ok: (c: Client) => boolean): Client {
  for (let seed = 1; seed < 500; seed++) {
    const c = generateDay(day, seed).find(ok);
    if (c) return c;
  }
  throw new Error('no such client');
}

/** Play the current step with the right answer. */
function solve(s: OpSession): void {
  const sol = s.solution();
  if (!sol) return;
  if (sol.action === 'greet') s.greet(sol.arg as 'uz');
  if (sol.action === 'pocket') s.resolvePocket('return');
  if (sol.action === 'accept') s.acceptCount();
  if (sol.action === 'enter') s.enter(sol.arg as string);
  if (sol.action === 'check') s.check(sol.arg as number | null);
  if (sol.action === 'choose') s.choose(sol.arg as number);
  if (sol.action === 'payout') s.payout(fromDrawer(s, sol.arg as number));
  if (sol.action === 'talk') s.talk(sol.arg as number);
}

function playSession(s: OpSession, limit = 30): void {
  for (let i = 0; i < limit && !s.done; i++) solve(s);
}

describe('money', () => {
  it('formats and rounds in the client favour', () => {
    expect(fmt(1850000)).toBe('1\u202f850\u202f000');
    expect(roundPayout(227850)).toBe(228000);
    expect(notesTotal({ 200000: 5, 1000: 3 })).toBe(1003000);
    expect(splitAmount(650000, [200000, 50000])).toEqual({ 200000: 3, 50000: 1 });
  });
});

describe('generation', () => {
  it('is deterministic per seed and follows the day plan', () => {
    for (let d = 1; d <= LAST_DAY; d++) {
      const a = generateDay(d, 42);
      const b = generateDay(d, 42);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(a.length).toBe(dayPlan(d).clients);
      for (const c of a) expect(dayPlan(d).ops).toContain(c.op);
    }
    expect(generateExam(1)).toHaveLength(5);
  });
  it('day 2 has an expired-document trap and the exchange novelty', () => {
    const cs = generateDay(2, 7);
    expect(cs.some((c) => c.data.kind === 'withdraw' && c.data.trap === 'expired')).toBe(true);
    expect(cs.slice(0, 2).every((c) => c.op === 'exchange')).toBe(true);
  });
  it('impostor differs in exactly one stable trait', () => {
    const r = new Rng(3);
    for (let i = 0; i < 50; i++) {
      const f = randomFace(r, r.chance(0.5), 1);
      expect(sameStable(f, impostor(r, f).face)).toBe(false);
    }
  });
});

describe('ledger fingerprints (П13)', () => {
  it('finds one-note, line, double and rate differences', () => {
    const lines = [
      { id: 1, time: 0, ticket: 'К-1', name: '', kind: 'deposit' as const, label: '', amount: 750000, actual: 750000, replay: '' },
      { id: 2, time: 0, ticket: 'К-2', name: '', kind: 'exchange' as const, label: '', amount: -3795000, actual: -3825000, replay: '', usd: 300, rateUsed: USD_SELL, rateRight: USD_BUY },
    ];
    expect(fingerprints(-200000, lines).map((f) => f.fp)).toContain('note');
    expect(fingerprints(-750000, lines).map((f) => f.fp)).toContain('line');
    expect(fingerprints(-1500000, lines).map((f) => f.fp)).toContain('double');
    const rate = fingerprints(-30000, lines).find((f) => f.fp === 'rate');
    expect(rate?.lineIds).toEqual([2]);
  });
});

describe('sessions', () => {
  it('every operation played correctly keeps the drawer balanced', () => {
    for (let d = 1; d <= LAST_DAY; d++) {
      const ledger = new Ledger(PRESETS.normal.notes);
      for (const c of [...generateDay(d, 11), ...generateExam(11)]) {
        const s = new OpSession(c, ledger, d, () => 600);
        playSession(s);
        expect(s.done).toBe(true);
        expect(s.noticed).toBe(false);
        expect(s.hidden).toEqual([]);
      }
      expect(ledger.diff()).toBe(0);
    }
  });

  it('crediting the claimed amount instead of the machine total (П14) leaves a one-note shortage', () => {
    const c = generateDay(1, 5).find((x) => x.data.kind === 'deposit' && x.data.claimed) as Client;
    const ledger = new Ledger(PRESETS.normal.notes);
    const s = new OpSession(c, ledger, 1, () => 700);
    s.greet(c.person.lang);
    s.acceptCount();
    s.enter(String(c.data.kind === 'deposit' ? c.data.claimed : 0));
    expect(s.done).toBe(true);
    expect(ledger.diff()).toBe(-50000);
    expect(ledger.candidates().map((f) => f.fp)).toContain('note');
  });

  it('a wrong rate column overpays and is caught as a rate difference', () => {
    const c = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((seed) => generateDay(2, seed)).find((x) => x.op === 'exchange' && !x.strict) as Client;
    const ledger = new Ledger(PRESETS.normal.notes);
    const s = new OpSession(c, ledger, 2, () => 600);
    s.greet(c.person.lang);
    s.acceptCount();
    s.choose(1);
    const usd = c.data.kind === 'exchange' ? c.data.usdTotal : 0;
    s.enter(String(usd));
    const st = s.step;
    expect(st.t).toBe('payout');
    if (st.t === 'payout') s.payout(splitAmount(st.target, [200000, 100000, 50000, 10000, 5000, 1000]) ?? {});
    expect(ledger.diff()).toBeLessThan(0);
    expect(ledger.candidates().map((f) => f.fp)).toContain('rate');
  });

  it('serving an expired document is a hidden mistake; refusing politely is not', () => {
    const c = generateDay(2, 9).find((x) => x.data.kind === 'withdraw' && x.data.trap === 'expired') as Client;
    const a = new OpSession(c, new Ledger(PRESETS.normal.notes), 2, () => 600);
    a.greet(c.person.lang);
    a.check(null);
    expect(a.hidden).toContain('expiredServed');
    const b = new OpSession(c, new Ledger(PRESETS.normal.notes), 2, () => 600);
    playSession(b);
    expect(b.refused).toBe(true);
    expect(b.hidden).toEqual([]);
  });

  it('a mistyped utility account shows a different address', () => {
    const c = generateDay(3, 4).find((x) => x.op === 'utility') as Client;
    const s = new OpSession(c, new Ledger(PRESETS.normal.notes), 3, () => 600);
    s.greet(c.person.lang);
    const acc = c.data.kind === 'utility' ? c.data.account : '';
    const wrong = acc.slice(0, 7) + String((Number(acc[7]) + 1) % 10);
    s.enter(wrong);
    expect(s.step.t).toBe('check');
    if (s.step.t === 'check') {
      expect(s.step.rows.some((r) => r.mismatch)).toBe(true);
      s.check(s.step.rows.findIndex((r) => r.mismatch));
    }
    expect(s.step.t).toBe('enter'); // back to typing the account
  });
});

describe('the drawer can always pay', () => {
  it('every payout of 120 weeks fits the drawer and a sane number of notes, with every morning preset', () => {
    for (const preset of ['normal', 'small', 'large'] as const) {
      let vault = 0;
      for (let seed = 1; seed <= 120; seed++) {
        for (let d = 1; d <= LAST_DAY; d++) {
          const ledger = new Ledger(PRESETS[preset].notes);
          for (const c of [...generateDay(d, seed), ...(d === LAST_DAY ? generateExam(seed) : [])]) {
            const s = new OpSession(c, ledger, d, () => 600);
            for (let i = 0; i < 30 && !s.done; i++) {
              if (s.step.t === 'payout') expect(countNotes(fromDrawer(s, s.step.target))).toBeLessThanOrEqual(MAX_PAYOUT_NOTES);
              solve(s);
            }
            expect(s.done).toBe(true);
          }
          expect(ledger.diff()).toBe(0);
          expect(Object.values(ledger.drawer).every((n) => (n ?? 0) >= 0)).toBe(true);
          vault += ledger.lines.filter((l) => l.kind === 'vault').length;
        }
      }
      if (preset === 'small') expect(vault).toBeGreaterThan(0); // otherwise this test proves nothing
    }
  });

  it('a vault line never becomes a suspect in the evening', () => {
    const ledger = new Ledger({ 1000: 5 });
    ledger.topUp(200000, 600);
    expect(ledger.lines).toHaveLength(1);
    expect(ledger.diff()).toBe(0);
    ledger.pay({ 200000: 1 }); // a note lost
    for (const f of ledger.candidates()) expect(f.lineIds).toEqual([]);
  });
});

describe('typed sums', () => {
  it('a sum without its zeros is stopped by the system and costs nothing', () => {
    const c = find(1, (x) => x.data.kind === 'withdraw' && x.data.trap === 'none');
    const s = new OpSession(c, new Ledger(PRESETS.normal.notes), 1, () => 600);
    until(s, 'enter');
    s.enter(String((c.data.kind === 'withdraw' ? c.data.amount : 0) / 1000));
    expect(s.step.t).toBe('enter');
    s.enter('0');
    expect(s.step.t).toBe('enter');
    expect(s.noticed).toBe(false);
  });

  it('a wrong withdrawal sum can be retyped before the money is handed over', () => {
    const c = find(1, (x) => x.data.kind === 'withdraw' && x.data.trap === 'none');
    const ledger = new Ledger(PRESETS.normal.notes);
    const s = new OpSession(c, ledger, 1, () => 600);
    until(s, 'enter');
    s.enter('50000');
    expect(s.step.t).toBe('payout');
    s.retypeSum();
    expect(s.step.t).toBe('enter');
    playSession(s);
    expect(s.noticed).toBe(false);
    expect(ledger.diff()).toBe(0);
  });

  it('a wrong withdrawal sum handed over is noticed, and both the money and the journal are corrected', () => {
    for (const delta of [-50000, 50000]) {
      const c = find(1, (x) => x.data.kind === 'withdraw' && x.data.trap === 'none' && x.data.amount > 500000);
      const amount = c.data.kind === 'withdraw' ? c.data.amount : 0;
      const ledger = new Ledger(PRESETS.normal.notes);
      const s = new OpSession(c, ledger, 1, () => 600);
      until(s, 'enter');
      s.enter(String(amount + delta));
      s.payout(fromDrawer(s, amount + delta));
      expect(s.done).toBe(true);
      expect(s.noticed).toBe(true);
      expect(ledger.lines.at(-1)?.amount).toBe(-amount);
      expect(ledger.diff()).toBe(0);
    }
  });

  it('an extra note on the tray still becomes an evening shortage when the client keeps silent', () => {
    const c = find(1, (x) => x.data.kind === 'withdraw' && x.data.trap === 'none' && !x.strict);
    const amount = c.data.kind === 'withdraw' ? c.data.amount : 0;
    const ledger = new Ledger(PRESETS.normal.notes);
    const s = new OpSession(c, ledger, 1, () => 600);
    until(s, 'payout');
    s.payout(fromDrawer(s, amount + 5000));
    expect(ledger.diff()).toBe(-5000);
    expect(ledger.culprits()).toHaveLength(1);
  });
});

describe('impostors', () => {
  it('always differ in something the player can see on both portraits', () => {
    let n = 0;
    for (let seed = 1; seed <= 400; seed++) {
      for (const c of [...generateDay(3, seed), ...generateExam(seed)]) {
        if (c.data.kind !== 'withdraw' || c.data.trap !== 'face') continue;
        n++;
        const doc = c.data.doc.face;
        const live = c.person.face;
        const seen = comparableTraits(doc, live).filter((t) => doc[t] !== live[t]);
        expect(seen).toHaveLength(1);
      }
    }
    expect(n).toBeGreaterThan(300);
  });
});

describe('a slow beginner', () => {
  const playSlowly = (day: number, seed: number, secPerClient: number): number => {
    const st = newGame(seed);
    st.day = day;
    const shift = new Shift(st, 'normal');
    let busy = 0;
    for (let t = 0; t < 40000 && shift.phase !== 'over'; t++) {
      if (shift.phase === 'lunch') shift.finishLunch();
      if (!shift.session) shift.callNext();
      if (shift.session && (busy += 0.1) >= secPerClient) {
        playSession(shift.session);
        shift.completeSession();
        busy = 0;
      }
      shift.tick(0.1);
    }
    expect(shift.phase).toBe('over');
    return shift.results.filter((r) => r.left).length;
  };
  it('never loses a client on day 1, even at three minutes per client', () => {
    for (let seed = 1; seed <= 12; seed++) for (const sec of [60, 100, 180]) expect(playSlowly(1, seed, sec)).toBe(0);
  });
  it('can still lose clients later in the week', () => {
    expect([1, 2, 3, 4, 5, 6].some((seed) => playSlowly(4, seed, 180) > 0)).toBe(true);
  });
});

describe('a closed tab', () => {
  it('continues the same day after the last served client', () => {
    const st = newGame(31);
    const shift = new Shift(st, 'normal');
    const step = (sh: Shift): void => {
      if (!sh.session) sh.callNext();
      if (sh.session) {
        playSession(sh.session);
        sh.completeSession();
      }
      sh.tick(0.5);
    };
    while (shift.results.length < 3) step(shift);
    const store = memStore();
    st.shift = shift.save();
    save(st, store);
    // whatever happens after the save does not leak into it
    step(shift);
    const st2 = load(store);
    expect(st2?.shift?.results).toHaveLength(3);
    const again = Shift.restore(st2 as NonNullable<typeof st2>, (st2 as NonNullable<typeof st2>).shift as NonNullable<typeof st.shift>);
    let guard = 0;
    while (again.phase !== 'over' && guard++ < 20000) step(again);
    expect(again.phase).toBe('over');
    expect(again.results).toHaveLength(dayPlan(1).clients);
    expect(new Set(again.results.map((r) => r.clientId)).size).toBe(dayPlan(1).clients);
    expect(again.ledger.diff()).toBe(0);
  });

  it('a counted day is marked, so the evening is not replayed', () => {
    const st = newGame(5);
    const shift = new Shift(st, 'normal');
    st.shift = shift.save();
    closeDay(st, shift, { diff: 0, found: false }, []);
    expect(st.closedDay).toBe(1);
    expect(st.shift).toBeUndefined();
    nextDay(st);
    expect(st.closedDay).not.toBe(st.day);
  });
});

describe('rating and stars', () => {
  it('rates clients 1..5', () => {
    expect(rateClient({ op: 'deposit', seconds: 20, clientNoticedError: false, wentRed: false, answeredInLang: true, normActive: true, strict: false }).stars).toBe(5);
    expect(rateClient({ op: 'deposit', seconds: 99, clientNoticedError: true, wentRed: true, answeredInLang: false, normActive: true, strict: true }).stars).toBe(1);
    expect(dayScore([5, 5], [-3])).toBe(4);
    expect(nextStars(2.5, 4.5)).toBe(3);
  });
});

describe('building', () => {
  it('keeps the path to the window free and gives cozy and seats', () => {
    const l = startLayout();
    expect(canPlace(l, 'chair', 5, 3).ok).toBe(false);
    expect(canPlace(l, 'chair', 1, 3).ok).toBe(false);
    expect(canPlace(l, 'plant', 2, 3).ok).toBe(true);
    const withPlant = [...l, { id: 'plant', x: 2, y: 3, boughtDay: 1 }];
    expect(cozyAt(withPlant, 1, 3)).toBeGreaterThan(0);
    expect(decayAt(withPlant, 1, 3, true, true)).toBeLessThan(decayAt(withPlant, 1, 3, false, true));
    expect(seats(l).length).toBe(3);
    expect(seats(l).some((s) => !s.visible)).toBe(true); // the far corner chair does not see the board
  });
});

describe('save', () => {
  it('round-trips and rejects tampering', () => {
    const store = memStore();
    const st = newGame(77);
    st.day = 3;
    st.fund = 123000;
    expect(save(st, store)).toBe(true);
    expect(load(store)?.fund).toBe(123000);
    const raw = JSON.parse(store.getItem('bank-teller-save-v1') ?? '{}');
    raw.body = raw.body.replace('123000', '999999');
    store.setItem('bank-teller-save-v1', JSON.stringify(raw));
    expect(load(store)).toBeNull();
  });
});

describe('full week autoplay', () => {
  it('plays five days with correct answers: balanced cash, no one leaves, exam passed', () => {
    const st = newGame(2026);
    for (;;) {
      morningOutcomes(st);
      const shift = new Shift(st, 'normal');
      let guard = 0;
      while (shift.phase !== 'over' && guard++ < 20000) {
        if (shift.phase === 'lunch') shift.finishLunch();
        if (!shift.session) shift.callNext();
        if (shift.session) {
          playSession(shift.session);
          shift.completeSession();
        }
        shift.tick(0.5);
      }
      expect(shift.phase).toBe('over');
      expect(shift.ledger.diff()).toBe(0);
      const sum = closeDay(st, shift, { diff: 0, found: false }, []);
      expect(sum.left).toBe(0);
      expect(sum.served).toBe(dayPlan(st.day).clients);
      if (!nextDay(st)) break;
    }
    expect(st.rank).toBe('cashier');
    expect(st.examScore).toBe(5);
    expect(st.stars).toBeGreaterThan(2.5);
    expect(st.fund).toBeGreaterThan(1500000);
  });
});

describe('playtest log', () => {
  it('summarizes timings, mistakes, notes and days without personal data', async () => {
    const { emptyLog, summarize, loadLog, saveLog } = await import('../../src/game/playlog');
    const log = emptyLog('390×844, сенсор');
    log.runs = 2;
    log.playSec = 754;
    log.lastScreen = 'reconcile';
    log.lastDay = 2;
    log.clients.push(
      { day: 1, ticket: 'К-001', op: 'deposit', sec: 30, steps: { greet: 3, countIn: 12, enter: 15 }, stars: 5, reasons: [], hints: 0, slips: 0, hidden: [], noticed: false },
      { day: 2, ticket: 'К-004', op: 'withdraw', sec: 70, steps: { greet: 4, check: 40, enter: 10, payout: 16 }, stars: 2, reasons: [], hints: 1, slips: 2, hidden: ['wrongPerson'], noticed: true },
      { day: 2, ticket: 'К-005', op: 'exchange', sec: 0, steps: {}, stars: 1, reasons: [], hints: 0, slips: 0, hidden: [], noticed: false, left: true },
    );
    log.days.push({ day: 1, served: 1, left: 0, meanStars: 5, diff: -50000, found: false, reconSec: 95, bought: ['Стул'] });
    log.notes.push({ day: 2, where: 'смена, К-004 выдача, проверка документа', text: 'не понял, где срок' });
    const t = summarize(log);
    expect(t).toContain('обслужено 2, ушли не дождавшись 1');
    expect(t).toContain('начинал игру заново: 1 раз');
    expect(t).toContain('проверка документа 40 с'); // slowest step listed first
    expect(t.indexOf('проверка документа 40')).toBeLessThan(t.indexOf('пересчёт денег 12'));
    expect(t).toContain('выдал деньги по чужому паспорту');
    expect(t).toContain('недостача 50');
    expect(t).toContain('купил: Стул');
    expect(t).toContain('не понял, где срок');
    expect(t).toContain('12 мин 34 с');
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    saveLog(storage, log);
    expect(loadLog(storage)?.clients.length).toBe(3);
    expect(loadLog({ getItem: () => '{broken' })).toBeNull();
  });
});
