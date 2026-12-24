import { canPlace, CATALOG, cellsOf, GRID_W, item, seesBoard, startLayout } from '../game/build';
import { dayLabel, dayPlan, LAST_DAY, OP_LABEL, USD_BUY, USD_SELL } from '../game/calendar';
import { closeDay, dayMoney, lateNews, morningOutcomes, nextDay } from '../game/day';
import { CAUSE_TEXT, causeOf, type Reconcile } from '../game/evening';
import { PRESETS } from '../game/ledger';
import { DENOMS, fmt, fmtSum, splitAmount } from '../game/money';
import { halfStars, xpForLevel, type ServeResult } from '../game/rating';
import type { Feedback, OpSession } from '../game/session';
import { fmtClock, Shift, type Outcome } from '../game/shift';
import { emptyLog, forgetUnsaved, HIDDEN_LABEL, LOG_KEY, loadLog, logChangedElsewhere, noteBuild, saveLog, SCREEN_LABEL, STEP_LABEL, type PlayLog } from '../game/playlog';
import { changedElsewhere, load, newGame, save, wipe, type GameState } from '../game/state';
import type { PlacedItem } from '../game/types';
import { faceSvg, glassesIcon, starRow } from './art';
import * as sfx from './audio';
import { button, clear, confirmButton, enterLabel, h, steady } from './dom';
import { Hall } from './hall';
import { renderStep, ruleFor, type PanelApi } from './panel';
import { recountView } from './recount';
import { modalOpen, openNote, openReport } from './report';

/** Below this height (a phone browser with its address bar) the hall gives way to the queue strip. Keep in sync with style.css. */
const SHORT_SCREEN = 760;
/** A second tap this soon after a new screen appeared was meant for the old one. */
const DOUBLE_TAP_MS = 250;
/** The same in the same place, where a slow double tap lands: nobody has read the new screen by then. */
const SAME_PLACE_MS = 400;
const SAME_PLACE_PX = 48;
/** The screen that appears within this time after a tap or a key was called by it. */
const OWN_TAP_MS = 300;
/** Reading time of a message: a long explanation stays longer. */
const TOAST_MS = 2600;
const TOAST_MS_PER_CHAR = 70;
const NOT_SAVED = 'Браузер не даёт сохранить игру: не закрывай вкладку';
const EMPTY_HALL = startLayout();
const EXAM_SIZE = 5;

type Screen = 'title' | 'morning' | 'shift' | 'reconcile' | 'results' | 'evening' | 'build' | 'final';

export class App {
  private top: HTMLElement;
  private topInfo: HTMLElement;
  private noteBtn: HTMLButtonElement;
  private hallWrap: HTMLElement;
  private panel: HTMLElement;
  private toasts: HTMLElement;
  private hall = new Hall();
  st: GameState | null = null;
  shift: Shift | null = null;
  screen: Screen = 'title';
  private preset: keyof typeof PRESETS = 'normal';
  private todaysOutcomes: Outcome[] = [];
  private lastKey = '';
  private keyHandler: ((e: KeyboardEvent) => boolean) | null = null;
  private ghost: string | null = null;
  private hintText: string | null = null;
  private hintEl: HTMLElement | null = null;
  private setGhost: ((v: string) => void) | null = null;
  /** a memo cut in half helps nobody: without room for it the button "?" takes its place and calls attention to itself */
  private foldMemo: () => boolean = () => false;
  /** what was said at the very end of an operation: it goes to the result card, not into a vanishing message */
  private lastWords: Feedback[] = [];
  /** clients who have walked out today and are already announced */
  private leftSeen = 0;
  /** messages that wait until nothing else is on the screen */
  private later: string[] = [];
  /** the shop: an item picked in the list, or one bought today that may be returned */
  private buildSel: string | null = null;
  private returning: PlacedItem | null = null;
  private hover: { x: number; y: number } | null = null;
  private t = 0;
  private showingResult: string | null = null;
  private topKey = '';
  /** when the panel was last replaced and by what (null: by itself): the second half of a double tap or key press must not land on the next screen */
  private panelAt = 0;
  private panelBy: 'tap' | 'key' | null = null;
  private panelTap = { x: 0, y: 0 };
  private lastTap = { x: 0, y: 0, at: -Infinity };
  private view = '';
  /** the step stands at its very end, where the main button is */
  private atEnd = false;
  /** the height of the panel that atEnd is about */
  private panelH = 0;
  /** rings of the waiting clients: replaces the hall on short screens while someone is at the window */
  private queue = h('div.queue-strip');
  private queueKey = '';
  private visorBtn: HTMLButtonElement | null = null;
  /** focus came from the Tab key: Enter/Space then belong to the focused button */
  private tabbing = false;
  private lastPress = { key: '', at: -Infinity };
  private ruleCounted = new Set<string>();
  private tornBundleDone = false;
  timeScale = 1;
  private root: HTMLElement;
  // playtest log (local only)
  private log: PlayLog = loadLog(safeStorage()) ?? emptyLog(deviceLabel());
  private pend: { id: string; steps: Record<string, number>; sec: number; hints: number } | null = null;
  private logSavedAt = 0;
  /** false: the browser keeps nothing, the report lives in the memory of this tab */
  private logKept = true;
  /** another tab may have played on while this one was out of sight */
  private checkTabs = false;

  constructor(root: HTMLElement) {
    this.top = h('header.topbar');
    // the info part is redrawn every frame; the note button lives outside it so taps are never lost
    this.topInfo = h('div.top-info');
    this.noteBtn = button('✎', () => this.addNote(), 'note-btn', { title: 'Заметка для разработчиков: что непонятно', 'aria-label': 'Заметка для разработчиков', 'data-test': 'note' });
    this.top.append(this.topInfo, this.noteBtn);
    this.hallWrap = h('div.hall-wrap', {}, this.hall.canvas, this.queue);
    this.panel = h('main.panel');
    this.toasts = h('div.toasts', { 'aria-live': 'polite' });
    root.append(this.top, this.hallWrap, this.panel, this.toasts);
    this.root = root;
    new ResizeObserver(() => this.hall.resize()).observe(this.hallWrap);
    // the phone is turned, or the browser's bars are back: the main button must not slide under the edge
    const scrolled = (e: Event): void => {
      const el = e.target as Element; // the panel itself or the widget in it
      if (el.scrollHeight > el.clientHeight) this.noteEnd(); // no finger has moved what fits: its size has changed
    };
    this.panel.addEventListener('scroll', scrolled, { capture: true, passive: true });
    new ResizeObserver(() => {
      this.panelH = this.panel.clientHeight;
      if (this.atEnd && this.panel.classList.contains('works')) this.toEnd(); // a card with a result is read from its top
    }).observe(this.panel);
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('pointerdown', () => (this.tabbing = false), true);
    window.addEventListener('pointerup', (e) => (this.lastTap = { x: e.clientX, y: e.clientY, at: performance.now() }), true);
    // a clicked button must not keep the focus: the next Enter or Space belongs to the step, not to it
    window.addEventListener('click', (e) => {
      const el = document.activeElement;
      if (e.detail > 0 && el instanceof HTMLElement && el.matches('#app button, #app summary')) el.blur();
    });
    // a tap counts by the moment the finger came down
    let down = { x: 0, y: 0, at: -Infinity };
    for (const type of ['pointerdown', 'pointerup', 'click'] as const) {
      this.panel.addEventListener(
        type,
        (e) => {
          if (!e.isTrusted || (type === 'click' && (e as MouseEvent).detail === 0)) return; // a script or a key
          if (type === 'pointerdown') down = { x: (e as MouseEvent).clientX, y: (e as MouseEvent).clientY, at: performance.now() };
          if (this.strayTap(down)) {
            e.stopPropagation();
            if (type === 'click') e.preventDefault();
          }
        },
        true,
      );
    }
    this.hall.canvas.addEventListener('pointermove', (e) => {
      // a finger has no hover: on a phone the free cells are marked instead
      this.hover = this.screen === 'build' && e.pointerType === 'mouse' ? this.hall.cellAt(e.clientX, e.clientY) : null;
    });
    this.hall.canvas.addEventListener('pointerleave', () => (this.hover = null));
    const cellTap = steady((key: string) => {
      const [x, y] = key.split(',').map(Number);
      this.buildClick(x ?? 0, y ?? 0);
    });
    this.hall.canvas.addEventListener('click', (e) => {
      if (this.screen !== 'build') return;
      const c = this.hall.cellAt(e.clientX, e.clientY);
      if (c) cellTap(`${c.x},${c.y}`);
    });
    for (const type of ['storage', 'pageshow']) window.addEventListener(type, () => (this.checkTabs = true));
    document.addEventListener('visibilitychange', () => (this.checkTabs = true));
    requestAnimationFrame(() => this.hall.resize());
    this.showTitle();
    let last = performance.now();
    const loop = (now: number): void => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      this.frame(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** The panel shows something else now: remember which tap has done it. */
  private panelChanged(): void {
    this.panelAt = performance.now();
    const last = Math.max(this.lastTap.at, this.lastPress.at);
    this.panelBy = this.panelAt - last >= OWN_TAP_MS ? null : last === this.lastTap.at ? 'tap' : 'key';
    this.panelTap = this.lastTap;
  }

  /** Was this tap meant for the screen that has just gone? */
  private strayTap(down: { x: number; y: number; at: number }): boolean {
    const since = down.at - this.panelAt;
    if (since < 0) return true;
    if (this.panelBy === 'key') return false; // one hand on the keys, the other on the mouse: this click is for the new screen
    const byTap = this.panelBy === 'tap'; // otherwise the screen has changed by itself, and any finger may be on its way to the old one
    if (byTap && Math.hypot(down.x - this.panelTap.x, down.y - this.panelTap.y) < SAME_PLACE_PX) return since < SAME_PLACE_MS;
    if (since >= DOUBLE_TAP_MS) return false;
    // a quick tap in another place is a quick cashier: the first digit at the window or "Исправить" under a line of the journal must not be lost.
    // Nobody hurries on the other screens, and a stray tap there may end the day
    return !byTap || (this.screen !== 'shift' && this.screen !== 'reconcile');
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (modalOpen()) return; // the note or the report is open: the game must not hear keys
    if (e.key === 'Tab') this.tabbing = true;
    if (e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement) return;
    const press = e.key === 'Enter' || e.key === ' ';
    if (e.repeat && e.key !== 'Backspace') {
      if (press) e.preventDefault(); // a held key must not confirm several screens in a row
      return;
    }
    // the same key pressed twice in a hurry was meant for the screen that has just gone; so was any key if the screen has changed by itself.
    // A digit typed into the new field is not: "1" chooses the rate, and the next "1" begins the sum. It can be seen and erased
    const now = performance.now();
    const typed = /^\d$/.test(e.key) && this.screen === 'shift' && this.shift?.session?.step.t === 'enter';
    if (!typed && now - this.panelAt < DOUBLE_TAP_MS && (!this.panelBy || (this.panelBy === 'key' && e.key === this.lastPress.key))) {
      e.preventDefault();
      return;
    }
    this.lastPress = { key: e.key, at: now };
    const el = document.activeElement;
    if (press && this.tabbing && el instanceof HTMLElement && el.matches('button, summary')) return;
    if (this.keyHandler?.(e)) {
      e.preventDefault();
      this.tabbing = false; // the player types now: the next Enter belongs to the step, not to the focused button
    } else if (e.code === 'KeyV' && this.screen === 'shift') this.useVisor();
  }

  /** Enter presses this button (screens with one obvious way forward). */
  private enterPresses(sel: string): void {
    this.keyHandler = (e) => {
      const b = e.key === 'Enter' ? (this.panel.querySelector(sel) as HTMLButtonElement | null) : null;
      if (!b || b.disabled) return false;
      b.click();
      return true;
    };
  }

  // ---------------- frame ----------------
  private frame(dt: number): void {
    if (modalOpen()) return; // tester's note/report is open: the game waits
    if (this.checkTabs) this.followOtherTab();
    this.t += dt;
    const sh = this.shift;
    this.trackPlay(dt, sh);
    const serving = this.screen === 'shift' && !!sh?.session;
    if (this.root.classList.contains('serving') !== serving) this.root.classList.toggle('serving', serving);
    if (this.root.dataset['screen'] !== this.screen) this.root.dataset['screen'] = this.screen;
    if (sh && this.screen === 'shift') {
      sh.tick(dt * this.timeScale);
      this.announceLeavers(sh);
      if (sh.phase === 'over' && !sh.session && !this.showingResult) {
        this.goReconcile();
        return;
      }
      const key = sh.session ? `s|${sh.session.client.id}|${sh.session.rev}` : `${sh.phase}|idle|${sh.waiting.length > 0}|${sh.doorsClosed}|${sh.moreToCome}|${sh.examResults.length}`;
      if (!this.showingResult && key !== this.lastKey) {
        this.lastKey = key;
        this.renderShift();
      }
      const q = this.panel.querySelector('[data-queue]');
      if (q) q.textContent = String(sh.waiting.length);
      const who = this.panel.querySelector('[data-next]');
      if (who && who.textContent !== nextTicket(sh)) who.textContent = nextTicket(sh);
      this.renderQueue(sh);
    }
    if (this.later.length && !this.toasts.childElementCount) this.toast(this.later.shift() ?? '', 'warn');
    this.renderTop();
    const layout = this.st?.layout ?? EMPTY_HALL;
    const entries = sh && (this.screen === 'shift' || this.screen === 'reconcile') ? sh.entries : [];
    const sel = this.screen === 'build' ? this.buildSel : null;
    const at = sel && this.hover ? anchorFor(sel, this.hover.x, this.hover.y) : null;
    const preview = sel && at ? { id: sel, ...at, ok: canPlace(layout, sel, at.x, at.y).ok } : null;
    this.hall.draw(layout, entries, {
      build: this.screen === 'build',
      preview,
      showCozy: this.screen === 'build',
      allowed: sel && item(sel).w ? (x, y) => { const a = anchorFor(sel, x, y); return canPlace(layout, sel, a.x, a.y).ok; } : null,
      boardText: sh?.current ? sh.current.client.ticket : '— — —',
      next: this.screen === 'shift' ? (sh?.next ?? null) : null,
      lampFixed: layout.some((p) => p.id === 'lamp'),
      t: this.t,
    });
  }

  /** A client who gives up says so: the hall is hidden while someone is at the window. */
  private announceLeavers(sh: Shift): void {
    const gone = sh.results.filter((r) => r.left);
    for (const r of gone.slice(this.leftSeen)) {
      this.logLeaver(sh.plan.day, r);
      this.later.push(`Клиент ${r.ticket} не дождался и ушёл`);
      sfx.leave();
    }
    if (gone.length !== this.leftSeen) this.persistLog();
    this.leftSeen = gone.length;
  }

  private logLeaver(day: number, r: ServeResult): void {
    this.log.clients.push({ day, ticket: r.ticket, op: r.op, sec: 0, steps: {}, stars: 1, reasons: [], hints: 0, slips: 0, hidden: [], noticed: false, left: true });
  }

  private renderTop(): void {
    const st = this.st;
    const sh = this.shift;
    const inShift = !!sh && this.screen === 'shift';
    const clock = !st ? '' : inShift ? fmtClock(sh.clock) : this.screen === 'title' ? '' : this.screen === 'morning' ? '08:30' : fmtClock(dayPlan(st.day).close + (this.screen === 'reconcile' ? 0 : 30));
    // money earned in the unfinished day counts everywhere, on the title screen too
    const today = this.screen === 'title' ? st?.shift?.results : inShift || this.screen === 'reconcile' ? sh?.results : null;
    const fund = st ? st.fund + (today ?? []).reduce((a, r) => a + r.income, 0) : 0;
    const key = st ? [st.day, clock, halfStars(st.stars), fund].join('|') : 'none';
    if (key === this.topKey) return; // called every frame: touch the page only when something changed
    this.topKey = key;
    this.noteBtn.hidden = !st;
    if (!st) {
      this.topInfo.replaceChildren(h('span.brand', {}, 'Касса'), h('span.muted', {}, 'прототип · первая неделя'));
      return;
    }
    const parts: (HTMLElement | null)[] = [
      h('span.day', {}, `День ${st.day}`, h('span.date', {}, ` · ${dayLabel(st.day)}`)),
      clock ? h('span.clock', {}, clock) : null,
      h('span.st', {}, starRow(halfStars(st.stars))),
      h('span.fund', { title: 'Фонд отделения (с заработанным за смену)' }, fmtShort(fund)),
    ];
    this.topInfo.replaceChildren(...(parts.filter(Boolean) as HTMLElement[]));
  }

  private renderQueue(sh: Shift): void {
    const list = sh.waiting.map((e) => Math.max(0, Math.ceil((e.patienceLeft / e.client.patience) * 20) * 5));
    const key = list.join(',');
    if (key === this.queueKey) return;
    this.queueKey = key;
    this.queue.replaceChildren(
      h('span', {}, list.length ? 'В очереди:' : 'В очереди никого'),
      ...list.map((k) => h('i', { style: `--k:${k}%;--c:${k > 50 ? 'var(--green)' : k > 20 ? 'var(--saffron)' : 'var(--red)'}` })),
    );
  }

  private toast(text: string, kind: 'ok' | 'warn' | 'bad' | 'info' = 'info'): void {
    // one message once, at most two on screen: the hall must stay visible
    for (const old of Array.from(this.toasts.children)) if (old.textContent === text) old.remove();
    const max = window.innerHeight < SHORT_SCREEN && this.root.classList.contains('serving') ? 1 : 2;
    const trouble = kind === 'bad' || kind === 'warn';
    while (this.toasts.childElementCount >= max) {
      // praise and small talk never push an explanation off the screen
      const old = trouble ? this.toasts.firstElementChild : this.toasts.querySelector('.ok, .info');
      if (!old) return;
      old.remove();
    }
    const t = h(`div.toast.${kind}` as 'div', {}, text);
    this.toasts.append(t);
    const ms = Math.max(TOAST_MS, text.length * TOAST_MS_PER_CHAR);
    window.setTimeout(() => t.classList.add('out'), ms);
    window.setTimeout(() => t.remove(), ms + 600);
  }

  private setPanel(...children: (HTMLElement | null)[]): void {
    this.keyHandler = null;
    const s = this.screen === 'shift' ? this.shift?.session : null;
    const view = [this.screen, this.st?.day ?? 0, this.shift?.phase ?? '', s?.client.id ?? '', s?.rev ?? '', this.showingResult ?? ''].join('|');
    const same = view === this.view;
    const at = this.panel.scrollTop;
    this.view = view;
    if (!same) this.panelChanged(); // a redraw of the same screen keeps listening
    clear(this.panel);
    this.panel.append(...(children.filter(Boolean) as HTMLElement[]));
    this.panel.classList.toggle('works', children.some((c) => !!c?.classList.contains('widget')));
    this.panel.scrollTop = same ? at : 0; // the list does not jump when one card in it changes
    this.atEnd = false;
  }

  // ---------------- playtest log ----------------
  private trackPlay(dt: number, sh: Shift | null): void {
    if (this.screen === 'title') return;
    this.log.playSec += dt;
    this.log.lastScreen = this.screen;
    this.log.lastDay = this.st?.day ?? 0;
    const s = sh && this.screen === 'shift' && !this.showingResult ? sh.session : null;
    if (s && s.step.t !== 'done') {
      if (!this.pend || this.pend.id !== s.client.id) this.pend = { id: s.client.id, steps: {}, sec: 0, hints: 0 };
      this.pend.sec += dt;
      this.pend.steps[s.step.t] = (this.pend.steps[s.step.t] ?? 0) + dt;
    }
    if (this.screen === 'reconcile' && this.log.recon) this.log.recon.sec += dt;
    if (this.log.playSec - this.logSavedAt > 10) this.persistLog();
  }

  private persistLog(): void {
    this.logSavedAt = this.log.playSec;
    this.logKept = saveLog(safeStorage(), this.log);
  }

  /** The report belongs to the phone, not to a tab: take over what another tab has added to it. */
  private syncLog(): void {
    if (this.logKept) this.log = loadLog(safeStorage()) ?? emptyLog(deviceLabel());
  }

  /** Before this tab writes to the report: what another tab has written there must stay. */
  private catchUp(): void {
    if (changedElsewhere() || logChangedElsewhere(safeStorage())) this.syncLog();
  }

  /** Two tabs with one game: the one that has fallen behind must not write its old day over the newer one. */
  private followOtherTab(): void {
    this.checkTabs = false;
    if (!changedElsewhere()) {
      this.catchUp();
      return;
    }
    const playing = this.screen !== 'title';
    this.syncLog();
    this.showTitle();
    if (playing) this.toast(this.st ? 'Игру открыли в другой вкладке: здесь последнее сохранение' : 'Игру стёрли в другой вкладке', 'info');
  }

  private logPurchases(): void {
    const day = this.log.days[this.log.days.length - 1];
    const st = this.st;
    if (!day || !st) return;
    day.bought = st.layout.filter((p) => p.boughtDay === st.day).map((p) => item(p.id).name);
    this.persistLog();
  }

  private whereNow(): string {
    const parts = [SCREEN_LABEL[this.screen] ?? this.screen];
    const s = this.screen === 'shift' ? this.shift?.session : null;
    if (s) parts.push(`${s.client.ticket} ${OP_LABEL[s.client.op].toLowerCase()}`, STEP_LABEL[s.step.t] ?? s.step.t);
    return parts.join(', ');
  }

  private addNote(): void {
    const where = this.whereNow();
    const day = this.st?.day ?? 0;
    openNote(where, (text) => {
      this.catchUp(); // the note may have been open for long: another tab has played on
      this.log.notes.push({ day, where, text });
      this.persistLog();
      this.toast('Заметка сохранена в отчёт', 'ok');
    }, () => this.showReport());
  }

  private showReport(): void {
    this.catchUp();
    this.persistLog();
    openReport(this.log, () => {
      this.shift = null;
      safeStorage()?.removeItem(LOG_KEY); // before the mark: another tab that sees it must not find the old report any more
      wipe();
      this.log = emptyLog(deviceLabel());
      this.showTitle();
    });
  }

  /** Autosave: the finished part of the day survives a closed or reloaded tab. */
  private saveShift(): boolean {
    if (!this.st || !this.shift) return false;
    this.st.shift = this.shift.save();
    this.st.today = this.todaysOutcomes;
    return save(this.st);
  }

  // ---------------- title ----------------
  showTitle(): void {
    this.screen = 'title';
    this.shift = null;
    this.showingResult = null;
    this.later = [];
    // nothing of the game that was here: which rules were shown to whom, the seconds of a client who was not served, his hint
    this.ruleCounted.clear();
    this.pend = null;
    this.ghost = null;
    this.hintText = null;
    const saved = load();
    this.st = saved;
    const calm = h('input', { type: 'checkbox', id: 'calm', 'data-test': 'calm' }) as HTMLInputElement;
    const mute = h('input', { type: 'checkbox', id: 'mute', 'data-test': 'mute' }) as HTMLInputElement;
    calm.checked = saved?.calm ?? false;
    mute.checked = saved?.muted ?? false;
    const settle = (st: GameState): void => {
      st.calm = calm.checked;
      st.muted = mute.checked;
      sfx.setMuted(st.muted);
      save(st);
    };
    this.setPanel(
      h(
        'div.card.title-card',
        {},
        h('h1', {}, 'Касса'),
        h('p.lead', {}, 'Ты — кассир-стажёр в маленьком отделении ташкентского массива «Ялпизобод». Считай, проверяй, помогай людям — и вечером перестраивай зал на заработанное.'),
        h(
          'div.actions.col',
          {},
          saved
            ? button(`Продолжить · день ${saved.day}`, () => {
                const latest = load(); // the title may have been open for a long time
                this.syncLog();
                if (!latest) return this.showTitle();
                latest.opened = (latest.opened ?? 0) + 1;
                settle(latest);
                this.log.resumed = (this.log.resumed ?? 0) + 1;
                this.persistLog();
                this.resume(latest);
              }, 'primary', { 'data-test': 'continue' })
            : null,
          // with a saved game the first press only asks: a stray tap must not wipe someone's week
          saved ? confirmButton('Новая игра', 'Точно? Эта неделя сотрётся. Нажми ещё раз', () => this.newGame(settle), '', { 'data-test': 'new' }) : button('Новая игра', () => this.newGame(settle), 'primary', { 'data-test': 'new' }),
        ),
        this.log.clients.length || this.log.notes.length ? button('Отчёт о прохождении', () => this.showReport(), 'ghosty', { 'data-test': 'report' }) : null,
        h('label.opt', { for: 'calm' }, calm, ' Спокойный режим — люди ждут дольше, без оценки за скорость'),
        h('label.opt', { for: 'mute' }, mute, ' Без звука'),
        h('p.fine', {}, 'Прототип первой недели. Банк, правила и курсы — игровые, в жизни всё строже.'),
        h('p.fine', { 'data-test': 'build-id' }, `Сборка ${__BUILD__}`),
      ),
    );
    this.enterPresses(saved ? '[data-test="continue"]' : '[data-test="new"]');
  }

  /** Continue where the save stopped: in the middle of the shift, in the evening, or in the morning. */
  private resume(st: GameState): void {
    const midDay = st.shift?.day === st.day ? st.shift : null;
    if (!midDay && st.closedDay !== st.day) {
      this.startDay(st);
      return;
    }
    this.st = st;
    noteBuild(this.log, __BUILD__);
    this.lastKey = '';
    if (midDay) {
      this.todaysOutcomes = st.today ?? [];
      this.shift = Shift.restore(st, midDay);
      const gone = this.shift.results.filter((r) => r.left);
      this.leftSeen = gone.length;
      this.later = [];
      forgetUnsaved(this.log, st.day, gone.map((r) => r.ticket));
      for (const r of gone) if (!this.log.clients.some((c) => c.left && c.day === st.day && c.ticket === r.ticket)) this.logLeaver(st.day, r);
      this.screen = 'shift';
      if (this.shift.phase !== 'over') this.toast('Продолжаем с последнего клиента', 'info');
    } else this.goEvening();
  }

  private newGame(settle: (st: GameState) => void): void {
    this.syncLog();
    wipe();
    this.log.runs++;
    this.persistLog();
    const st = newGame(Math.floor(Math.random() * 1e9));
    settle(st);
    this.startDay(st);
  }

  // ---------------- morning ----------------
  private startDay(st: GameState): void {
    this.st = st;
    noteBuild(this.log, __BUILD__);
    delete this.log.recon; // of a game that was given up in the evening
    this.shift = null;
    this.screen = 'morning';
    this.todaysOutcomes = morningOutcomes(st);
    this.tornBundleDone = false;
    this.preset = 'normal';
    this.renderMorning();
  }

  private renderMorning(): void {
    const st = this.st;
    if (!st) return;
    const plan = dayPlan(st.day);
    const cards: HTMLElement[] = [];
    cards.push(h('div.card.plan', {}, h('div.kicker', {}, `Утро · ${dayLabel(st.day)}`), h('h2', {}, `День ${st.day}`), h('p', {}, plan.note), plan.task ? h('p.task', {}, 'Задача дня: ', h('b', {}, plan.task.text)) : null));
    for (const o of this.todaysOutcomes) cards.push(h(`div.card.outcome.${o.fund < 0 || o.score < 0 ? 'bad' : 'good'}` as 'div', {}, h('div.kicker', {}, 'Итог прошлых решений'), h('p', {}, o.text, o.fund < 0 ? ` Из фонда удержали ${fmtSum(-o.fund)}.` : '')));
    if (st.day === 1 && st.passwordChanged === null) {
      cards.push(
        h(
          'div.card.story',
          {},
          h('p', {}, 'Заместитель управляющего Бахтиёр Аброрович тепло жмёт руку: «Вот логин, пароль временный. Потом поменяешь».'),
          h('p.sys', {}, 'Система: «Временный пароль пора сменить».'),
          h('div.choices', {}, button('Сменить сейчас', () => this.password(true), 'choice', { 'data-test': 'pw-change' }), button('Позже', () => this.password(false), 'choice ghosty', { 'data-test': 'pw-later' })),
        ),
      );
    } else if (plan.tornBundle && !this.tornBundleDone) {
      cards.push(this.tornBundleCard());
    } else {
      const kinds = Object.keys(PRESETS) as (keyof typeof PRESETS)[];
      const presetBtns = kinds.map((k) =>
        button(h('span', {}, h('b', {}, PRESETS[k].label), h('small', {}, PRESETS[k].hint)), () => {
          this.preset = k;
          presetBtns.forEach((b, i) => b.classList.toggle('on', kinds[i] === k));
        }, `choice preset${this.preset === k ? ' on' : ''}`, { 'data-test': `preset-${k}` }),
      );
      cards.push(h('div.card', {}, h('div.kicker', {}, 'Набор купюр в ящик'), h('div.choices.col', {}, ...presetBtns)));
      if (plan.ops.includes('exchange')) cards.push(h('div.card', {}, h('div.kicker', {}, 'Курсы на табло (условные)'), h('p', {}, `Доллар: покупка ${fmt(USD_BUY)} · продажа ${fmt(USD_SELL)}`)));
      cards.push(h('div.actions.dock', {}, button(enterLabel('Открыть двери'), () => this.openDoors(), 'primary big', { 'data-test': 'open' })));
    }
    this.setPanel(...cards);
    this.enterPresses('[data-test="open"]');
    this.panelChanged(); // the same morning, but other buttons are under the finger now
  }

  private password(change: boolean): void {
    if (!this.st) return;
    this.st.passwordChanged = change;
    if (change) {
      this.st.xp += 20;
      this.toast('Теперь пароль знаешь только ты: +20 опыта', 'ok');
    } else this.toast('Хорошо, сменишь потом', 'info');
    this.renderMorning();
  }

  private tornBundleCard(): HTMLElement {
    const card = h('div.card.story', {}, h('div.kicker', {}, 'Хранилище'), h('p', {}, `Из хранилища принесли пачку: 100\u00a0купюр по ${fmt(1000)}. Бумажная лента на ней надорвана.`), h('p.rule', {}, 'Лента на пачке цела — верим. Надорвана — считаем машинкой.'));
    const res = h('div');
    const lock = (): void => card.querySelectorAll<HTMLButtonElement>('.choices button').forEach((b) => (b.disabled = true));
    card.append(
      h('div.choices', {}, button('Поверить ленте', () => {
        lock();
        res.replaceChildren(h('p.bad', {}, 'Лента надорвана — верить ей нельзя. Считаем машинкой.'));
        res.scrollIntoView({ block: 'center' });
        this.after(1800, () => this.tornCount(res));
      }, 'choice ghosty', { 'data-test': 'torn-trust' }), button('Пересчитать машинкой', () => {
        lock();
        this.tornCount(res);
      }, 'choice', { 'data-test': 'torn-count' })),
      res,
    );
    return card;
  }

  private tornCount(res: HTMLElement): void {
    sfx.rustle(1.0);
    res.replaceChildren(h('p', {}, '…'));
    this.after(1000, () => {
      res.replaceChildren(h('p', {}, `Машинка: 99 × ${fmt(1000)} = ${fmt(99000)}. Не хватает ${fmt(1000)}.`), button('Составить акт и вернуть пачку', () => {
        this.tornBundleDone = true;
        this.toast('Акт составлен: за эту тысячу отвечаешь не ты', 'ok');
        if (this.st) this.st.xp += 15;
        this.renderMorning();
      }, 'primary', { 'data-test': 'torn-act' }));
      res.scrollIntoView({ block: 'center' });
    });
  }

  private after(ms: number, fn: () => void): void {
    window.setTimeout(fn, ms);
  }

  private openDoors(): void {
    if (!this.st) return;
    this.shift = new Shift(this.st, this.preset);
    this.screen = 'shift';
    this.lastKey = '';
    this.leftSeen = 0;
    this.later = [];
    this.ghost = null;
    this.hintText = null;
    if (!this.saveShift()) this.toast(NOT_SAVED, 'warn');
    sfx.ding();
  }

  // ---------------- shift ----------------
  private panelApi(sh: Shift): PanelApi {
    return {
      act: (fn) => {
        const s = sh.session;
        if (!s) return;
        const said = s.feedback.length;
        const rev = s.rev;
        fn();
        const fresh = s.feedback.slice(said);
        // a refused input changes nothing on the screen: digits, hint and tray stay
        if (s.rev !== rev) {
          this.ghost = null;
          this.hintText = null;
        }
        if (s.done) this.lastWords = fresh;
        else for (const f of fresh) this.toast(f.text, f.kind);
        if (fresh.some((f) => f.kind === 'bad')) sfx.bad();
        else if (fresh.some((f) => f.kind === 'ok')) sfx.chime();
      },
      ghost: this.ghost,
      stock: sh.session?.ledger.drawer ?? {},
      onKey: (fn) => {
        this.keyHandler = fn;
      },
      onGhost: (fn) => {
        this.setGhost = fn;
      },
    };
  }

  private renderShift(): void {
    const sh = this.shift;
    const st = this.st;
    if (!sh || !st) return;
    if (sh.phase === 'lunch') {
      const kept = this.saveShift();
      const gain = sh.lunchCharge;
      this.setPanel(
        h('div.card.lunch', {}, h('div.kicker', {}, 'Перерыв'), h('h2', {}, 'Обед'), h('p', {}, 'Мавлюда\u2011опа: «Посиди спокойно — заодно и очки подзарядятся».'), sh.visorOn ? h('p', {}, gain ? `Визор: +${gain}% заряда.` : 'Визор заряжен полностью.') : null, h('p.muted', {}, kept ? 'Игра сохранена.' : `${NOT_SAVED}.`), h('div.actions', {}, button(enterLabel('Продолжить'), () => {
          sh.finishLunch();
          this.saveShift();
          this.lastKey = '';
        }, 'primary', { 'data-test': 'lunch-ok' }))),
      );
      this.enterPresses('[data-test="lunch-ok"]');
      return;
    }
    const s = sh.session;
    if (!s) {
      const waiting = sh.waiting.length;
      const exam = sh.phase === 'exam';
      const label = exam ? enterLabel('Следующая ситуация') : h('span', {}, 'Следующий', h('span', { 'data-next': '1' }, nextTicket(sh)), h('kbd', {}, 'Enter'));
      const next = button(label, () => {
        if (sh.callNext()) {
          sfx.ding();
          this.lastKey = '';
        }
      }, 'primary big', { 'data-test': 'next', ...(waiting || exam ? {} : { disabled: true }) });
      const info = exam
        ? h('div.card.exam', {}, h('div.kicker', {}, `Экзамен · пройдено ${sh.examResults.length} из ${EXAM_SIZE}`), h('p', {}, 'Пять клиентов подряд — всё, что было за неделю. Провалить нельзя: за каждый верный ответ дают опыт. Касса здесь учебная, на вечернюю сверку она не влияет.'))
        : h(
            'div.card.idle',
            {},
            h('p', {}, 'В очереди: ', h('b', { 'data-queue': '1' }, String(waiting))),
            h('p.muted', {}, waiting ? (sh.doorsClosed ? 'Двери закрыты. Осталось обслужить тех, кто в зале.' : 'Цвет кольца над человеком — его терпение.') : sh.moreToCome ? 'Зал пуст — ждём клиентов.' : sh.plan.exam ? 'Клиентов на сегодня больше нет. Сейчас будет экзамен.' : 'Клиентов на сегодня больше нет — закрываемся.'),
          );
      this.setPanel(info, h('div.actions', {}, next));
      this.enterPresses('[data-test="next"]');
      return;
    }
    if (s.done) {
      this.renderResult(sh, s);
      return;
    }
    const c = s.client;
    // the memo: open for the first few times, later (or where it does not fit) behind the "?" button
    const rule = ruleFor(s);
    const ruleEl = rule ? h('div.rule', { 'data-test': 'rule' }, rule.text) : null;
    const help = rule ? button('?', () => showRule(ruleEl?.hidden === true), 'help', { 'data-test': 'help', title: 'Правило', 'aria-label': 'Правило' }) : null;
    const showRule = (on: boolean): void => {
      if (!ruleEl || !help) return;
      ruleEl.hidden = !on;
      help.setAttribute('aria-expanded', String(on));
      if (on) {
        this.panel.scrollTop = 0;
        this.atEnd = false; // it is being read now: a turn of the phone must not take it away
      } else this.noteEnd();
    };
    let fresh = false;
    if (rule) {
      const mark = `${c.id}:${rule.key}`;
      fresh = rule.always || this.ruleCounted.has(mark) || st.rulesSeen.filter((k) => k === rule.key).length < (window.innerHeight < SHORT_SCREEN ? 2 : 5);
      if (fresh && !this.ruleCounted.has(mark)) {
        this.ruleCounted.add(mark);
        st.rulesSeen.push(rule.key);
      }
    }
    if (ruleEl) ruleEl.hidden = !fresh;
    if (help) help.hidden = fresh;
    const header = h(
      // the sum to type is only in these words: they stay in sight whatever scrolls
      `div.client${s.step.t === 'enter' && s.step.sourceKind === 'speech' ? '.tells' : ''}` as 'div',
      {},
      faceSvg(c.person.face, 54),
      h(
        'div.who',
        {},
        h('div.who-top', {}, h('span.ticket', {}, c.ticket, c.exam ? ' · экзамен' : '', ' · ', OP_LABEL[c.op]), help, this.makeVisorBtn(sh)),
        h('div.bubble', {}, s.step.t === 'greet' ? s.step.line : s.request()),
      ),
    );
    this.setGhost = null;
    this.hintEl = h('div.hint', { 'aria-live': 'polite', hidden: !this.hintText }, this.hintText ?? '');
    this.keyHandler = null;
    const widget = renderStep(s, this.panelApi(sh));
    const kh = this.keyHandler;
    this.setPanel(header, this.hintEl, this.visorIntro(sh, s), ruleEl, widget);
    this.keyHandler = kh;
    this.foldMemo = () => {
      if (!ruleEl || !help || ruleEl.hidden || this.panel.scrollHeight - this.panel.clientHeight <= 2) return false;
      ruleEl.hidden = true;
      help.setAttribute('aria-expanded', 'false');
      if (help.hidden) {
        help.hidden = false;
        help.classList.add('new');
        help.append(h('span', {}, ' Правило'));
      }
      return true;
    };
    this.foldMemo();
    this.toEnd();
  }

  /** What scrolls when a step does not fit: the panel, or the widget in it on a phone lying on its side. */
  private scroller(): Element {
    const widget = this.panel.querySelector('.widget');
    return widget && getComputedStyle(widget).overflowY === 'auto' ? widget : this.panel;
  }

  /** If a step does not fit, its work area matters more than the top. */
  private toEnd(): void {
    const el = this.scroller();
    el.scrollTop = el.scrollHeight;
    this.atEnd = true;
  }

  /** Does it stand at its end now? While the height is changing the answer would be about the step before. */
  private noteEnd(): void {
    if (this.panel.clientHeight !== this.panelH) return;
    const el = this.scroller();
    this.atEnd = el.scrollHeight - el.clientHeight - el.scrollTop < 4;
  }

  /** The button with the glasses appears on day 2 without a word: its first two clients come with an explanation. */
  private visorIntro(sh: Shift, s: OpSession): HTMLElement | null {
    if (!sh.visorOn || !this.st || s.step.t !== 'greet') return null;
    const mark = `${s.client.id}:visor`;
    if (!this.ruleCounted.has(mark)) {
      if (this.st.rulesSeen.filter((k) => k === 'visor').length >= 2) return null;
      this.ruleCounted.add(mark);
      this.st.rulesSeen.push('visor');
    }
    return h('div.rule', {}, 'Кнопка с очками — визор. Подскажет на любом шаге, пока есть заряд.');
  }

  private makeVisorBtn(sh: Shift): HTMLButtonElement | null {
    this.visorBtn = sh.visorOn ? button('', () => this.useVisor(), 'visor-btn', { 'data-test': 'visor', title: 'Визор: подсказка за заряд', 'aria-label': 'Подсказка визора' }) : null;
    this.updateVisorBtn(sh);
    return this.visorBtn;
  }

  private updateVisorBtn(sh: Shift): void {
    this.visorBtn?.replaceChildren(glassesIcon(20), h('span', {}, `${Math.round(sh.charge)}%`), h('kbd', {}, 'V'));
    this.visorBtn?.classList.toggle('off', sh.charge < sh.hintCost());
  }

  private renderResult(sh: Shift, s: OpSession): void {
    const id = s.client.id;
    if (this.showingResult === id) return;
    const r = sh.completeSession();
    if (!r) return;
    this.showingResult = id;
    const p = this.pend && this.pend.id === id ? this.pend : { steps: {}, sec: 0, hints: 0 };
    this.log.clients.push({
      day: this.st?.day ?? 0,
      ticket: s.client.ticket,
      op: s.client.op,
      sec: Math.round(p.sec * 10) / 10,
      steps: Object.fromEntries(Object.entries(p.steps).map(([k, v]) => [k, Math.round(v * 10) / 10])),
      stars: r.stars,
      reasons: r.reasons,
      hints: p.hints,
      slips: s.feedback.filter((f) => f.kind === 'bad' || f.kind === 'warn').length,
      hidden: [...s.hidden],
      noticed: s.noticed,
      ...(s.offended ? { offended: true } : {}),
      ...(r.refused ? { refused: true } : {}),
      ...(s.client.exam ? { exam: true } : {}),
    });
    this.pend = null;
    this.persistLog();
    this.saveShift();
    // why the client is unhappy stays here for as long as the player reads
    const why = s.why.map((t) => h('p.why', {}, t));
    const words = this.lastWords.filter((f) => !s.why.includes(f.text)).map((f) => h('p.muted', {}, f.text));
    this.lastWords = [];
    const card = s.client.exam
      ? h(
          'div.card.result',
          {},
          h('div.kicker', {}, `Экзамен · ${sh.examResults.length} из ${EXAM_SIZE} · `, OP_LABEL[s.client.op]),
          h('h2', {}, s.flawless ? 'Верно!' : 'С ошибкой'),
          ...why,
          ...s.hidden.map((x) => h('p.why', {}, `${sentence(HIDDEN_LABEL[x])}.`)),
          ...(s.flawless ? words : []),
        )
      : h(
          'div.card.result',
          {},
          h('div.kicker', {}, s.client.ticket, ' · ', OP_LABEL[s.client.op], r.refused ? ' · отказ' : ''),
          h('div.big-stars', {}, starRow(r.stars)),
          ...why,
          h('div.reasons', {}, ...r.reasons.map((x) => h('span.chip', {}, x))),
          ...words,
          h('p', {}, `+${fmtSum(r.income)} в фонд · +${r.xp} опыта`),
        );
    if (s.client.exam ? s.flawless : r.stars >= 4) sfx.chime();
    const next = button(enterLabel('Дальше'), () => {
      this.showingResult = null;
      this.lastKey = '';
    }, 'primary', { 'data-test': 'result-ok' });
    this.setPanel(card, h('div.actions.dock', {}, next));
    this.enterPresses('[data-test="result-ok"]');
  }

  private useVisor(): void {
    const sh = this.shift;
    if (!sh || !sh.session || !sh.visorOn) return;
    const cost = sh.hintCost();
    const hint = sh.useHint();
    if (!hint) {
      this.toast(cost ? `Не хватает заряда: подсказка стоит ${cost}%` : 'Здесь визору нечего подсказать', 'info');
      return;
    }
    // shown in place: a redraw would lose the typed digits, the tray or the counted stack
    this.hintText = hint.text;
    this.ghost = hint.ghost ?? null;
    if (this.hintEl) {
      this.hintEl.textContent = hint.text;
      this.hintEl.hidden = false;
      if (this.foldMemo()) this.panelChanged(); // "?" may stand where the glasses were: a double tap must not open the memo again
      const client = this.hintEl.previousElementSibling;
      if (client && getComputedStyle(client).position === 'sticky') this.panel.scrollTop = 0; // else it would lie behind the client's words
      else this.hintEl.scrollIntoView({ block: 'nearest' });
      this.atEnd = false; // it is being read now, like the memo
    }
    this.updateVisorBtn(sh);
    if (hint.ghost) this.setGhost?.(hint.ghost);
    if (this.pend && cost) this.pend.hints++; // a second look at a paid hint is free and not a new one
  }

  // ---------------- reconciliation ----------------
  private goReconcile(): void {
    const sh = this.shift;
    if (!sh || !this.st) return;
    this.screen = 'reconcile';
    this.saveShift(); // after a reload the player comes straight back to the recount, and its time goes on
    if (this.log.recon?.day !== this.st.day) this.log.recon = { day: this.st.day, sec: 0, hints: 0 };
    this.persistLog();
    const out = h('div.stack-col');
    const btn = button(enterLabel('Пересчитать всё'), () => {
      start.remove();
      sfx.rustle(1.4);
      out.replaceChildren(h('p', {}, 'Машинка считает…'));
      this.after(1400, () => {
        if (this.screen === 'reconcile' && this.shift === sh) this.showRecount(sh, out);
      });
    }, 'primary big', { 'data-test': 'recount' });
    const start = h('div.stack-col', {}, h('div.card', {}, h('div.kicker', {}, `${fmtClock(sh.plan.close)} · Вечерняя сверка`), h('h2', {}, 'Сверяем кассу с журналом'), h('p.muted', {}, `Должно быть: ${fmt(sh.ledger.start)} с утра плюс всё записанное за день.`)), h('div.actions', {}, btn));
    this.setPanel(start, out);
    this.enterPresses('[data-test="recount"]');
  }

  private showRecount(sh: Shift, out: HTMLElement): void {
    const st = this.st;
    if (!st) return;
    out.replaceChildren(
      recountView(sh, {
        toast: (text, kind) => this.toast(text, kind),
        price: (shortage) => dayMoney(st, sh, { diff: -shortage, found: false, rest: -shortage, owed: 0 }).paid,
        onHint: () => {
          if (this.log.recon) this.log.recon.hints++;
          this.persistLog();
        },
        onFix: () => this.saveShift(),
        onRedraw: () => this.panelChanged(),
        onDone: (rec) => this.goResults(rec),
      }),
    );
    this.panel.scrollTop = 0;
    this.enterPresses('[data-test="to-results"]');
    this.panelChanged(); // an impatient tap on "Машинка считает…" must not press what has come instead
  }

  // ---------------- results ----------------
  private goResults(rec: Reconcile): void {
    const st = this.st;
    const sh = this.shift;
    if (!st || !sh || this.screen !== 'reconcile') return;
    const s = closeDay(st, sh, rec, this.todaysOutcomes);
    save(st);
    const { sec, hints } = this.log.recon ?? { sec: 0, hints: 0 };
    delete this.log.recon;
    this.log.days.push({ day: s.day, served: s.served, left: s.left, meanStars: Math.round(s.meanStars * 10) / 10, diff: rec.diff, rest: rec.rest, found: rec.found, reconSec: Math.round(sec), ...(hints ? { reconHints: hints } : {}) });
    this.persistLog();
    this.screen = 'results';
    for (const t of Array.from(this.toasts.querySelectorAll('.info'))) t.remove(); // the tips of the search are over
    // whoever gave up the search still learns where it was
    const missed = rec.rest ? sh.ledger.lines.filter((l) => !l.fixed && causeOf(l)).slice(0, 3) : [];
    const rows: ([string, string] | null)[] = [
      ['Обслужено', String(s.served) + (s.refused ? ` (отказов по правилу: ${s.refused})` : '')],
      ['Ушли, не дождавшись', String(s.left)],
      ['Средняя оценка', s.meanStars.toFixed(1).replace('.', ',')],
      ['Заработано за операции', `+${fmtSum(s.income)}`],
      s.bonus ? ['Премия за довольных клиентов', `+${fmtSum(s.bonus)}`] : null,
      s.cleanBonus ? ['Касса сошлась', `+${fmtSum(s.cleanBonus)}`] : null,
      rec.diff && !s.shortage ? ['Касса', 'ошибка найдена, недостачи нет'] : null,
      s.shortage ? ['Недостача', fmtSum(s.shortage)] : null,
      s.shortage ? ['За неё из фонда', `−${fmtSum(s.paid)}${s.paid < s.shortage ? ', остальное закрыл банк' : ''}`] : null,
      ['Фонд отделения', fmtSum(s.fund)],
      s.taskDone === null ? null : ['Задача дня', s.taskDone ? 'выполнена' : 'не выполнена'],
      ['Опыт', `+${s.xp}`],
    ];
    this.setPanel(
      h(
        'div.card.results',
        {},
        h('div.kicker', {}, `Итоги дня ${s.day}`),
        h('div.stars-move', {}, starRow(s.starsBefore), h('span', {}, '→'), starRow(s.starsAfter)),
        ...s.events.map((e) => h('p.event', {}, e)),
        h('table', {}, ...rows.flatMap((r) => (r ? [h('tr', {}, h('td', {}, r[0]), h('td', {}, r[1]))] : []))),
        s.hallNote ? h('p.muted', {}, s.hallNote) : null,
        ...missed.map((l) => h('p.why', {}, `Ошибка была здесь: ${l.ticket}. ${CAUSE_TEXT[causeOf(l) ?? 'extra']}`)),
        s.levelAfter > s.levelBefore ? h('p.lvl', {}, `Новый уровень: ${s.levelAfter}!`) : null,
        h('p.muted', {}, `Уровень ${st.level} · опыт ${st.xp} из ${xpForLevel(st.level)}`),
      ),
      h('div.actions.dock', {}, button('Отчёт', () => this.showReport(), 'ghosty side', { 'data-test': 'report' }), button(enterLabel('Дальше'), () => this.goEvening(), 'primary', { 'data-test': 'results-ok' })),
    );
    this.enterPresses('[data-test="results-ok"]');
  }

  private goEvening(): void {
    const st = this.st;
    if (!st) return;
    this.screen = 'evening';
    if (st.day === 1) {
      this.setPanel(
        h(
          'div.card.story',
          {},
          h('div.kicker', {}, 'Вечер'),
          h('p', {}, 'Мавлюда\u2011опа просит принести из кладовки чайник. Там — пыльная коробка с наклейкой «Прототип. Списать. Б. А.».'),
          h('p', {}, 'Внутри лёгкие очки со светящейся линией по краю. Ты примеряешь: над чайником — «закипел». Над Мавлюдой\u2011опой — «Сотрудник. Не сканирую».'),
          h('p', {}, 'Она смеётся: «Завтра попробуешь. Иди домой».'),
          h('div.actions', {}, button(enterLabel('Обустроить зал'), () => this.goBuild(), 'primary', { 'data-test': 'evening-ok' })),
        ),
      );
      this.enterPresses('[data-test="evening-ok"]');
    } else this.goBuild();
  }

  // ---------------- build ----------------
  private goBuild(): void {
    this.screen = 'build';
    this.buildSel = null;
    this.returning = null;
    this.renderBuild();
  }

  private renderBuild(): void {
    const st = this.st;
    if (!st) return;
    const list = h(
      'div.catalog',
      {},
      ...CATALOG.filter((c) => c.fromDay <= st.day).map((c) => {
        const have = c.once ? st.layout.find((p) => p.id === c.id) : undefined;
        const fresh = have?.boughtDay === st.day;
        return h(
          `button.cat${this.buildSel === c.id || (fresh && this.returning === have) ? '.on' : ''}${st.fund < c.price || have ? '.dis' : ''}` as 'button',
          { type: 'button', onclick: () => this.selectItem(c.id), 'data-test': `cat-${c.id}`, ...(have && !fresh ? { disabled: true } : {}) },
          h('b', {}, c.name),
          h('small', {}, have ? (fresh ? 'куплено сегодня' : 'сделано') : `${fmtShort(c.price)} · ${c.note}`),
        );
      }),
    );
    this.setPanel(
      h(
        'div.card.shop',
        {},
        h('div.kicker', {}, 'Обустройство зала'),
        h('p', {}, 'Фонд отделения: ', h('b', {}, fmtSum(st.fund))),
        h('p.muted', {}, 'На стульях и в уютном зале ждут терпеливее. Жёлтые клетки — уют.'),
      ),
      list,
      this.buildDock(st),
    );
  }

  /** The bottom bar: what is picked and what to do with it, or the way out of the shop. */
  private buildDock(st: GameState): HTMLElement {
    const drop = (): void => {
      this.buildSel = null;
      this.returning = null;
      this.renderBuild();
      this.panelChanged(); // the bar has changed under the finger: a double tap must not end the day
    };
    const back = this.returning;
    if (back) {
      const it = item(back.id);
      return h(
        'div.actions.dock.ask',
        {},
        h('p', {}, h('b', {}, it.name), ': купили сегодня. Вернуть?'),
        button('Оставить', drop, 'ghosty', { 'data-test': 'keep' }),
        button(`Вернуть ${fmtShort(it.price)}`, () => {
          st.layout.splice(st.layout.indexOf(back), 1);
          st.fund += it.price;
          save(st);
          this.toast('Вернули, деньги снова в фонде', 'info');
          drop();
        }, 'primary', { 'data-test': 'return' }),
      );
    }
    if (this.buildSel) {
      const it = item(this.buildSel);
      return h(
        'div.actions.dock.ask',
        {},
        h('p', {}, h('b', {}, it.name), `, ${fmtShort(it.price)}`, it.w ? ' — коснись в зале клетки с зелёной точкой' : ''),
        button('Отмена', drop, 'ghosty', { 'data-test': 'cancel' }),
        it.w ? null : button('Купить', () => this.buy(st, it.id, -1, -1), 'primary', { 'data-test': 'buy' }),
      );
    }
    return h('div.actions.dock', {}, button(st.day >= LAST_DAY ? 'Итоги недели' : 'Завершить день', () => {
      this.logPurchases();
      this.endEvening();
    }, 'primary', { 'data-test': 'build-done' }));
  }

  private selectItem(id: string): void {
    const st = this.st;
    if (!st) return;
    const it = item(id);
    this.buildSel = null;
    this.returning = (it.once && st.layout.find((p) => p.id === id && p.boughtDay === st.day)) || null;
    if (!this.returning) {
      if (st.fund < it.price) this.toast(`Не хватает денег: ${it.name.toLowerCase()} стоит ${fmtShort(it.price)}`, 'info');
      else this.buildSel = id;
    }
    this.renderBuild();
  }

  private buildClick(x: number, y: number): void {
    const st = this.st;
    if (!st) return;
    const here = st.layout.find((p) => cellsOf(p).some(([cx, cy]) => cx === x && cy === y));
    if (here && (here.boughtDay === st.day || !this.buildSel)) {
      if (here.boughtDay === st.day) {
        this.buildSel = null;
        this.returning = here;
        this.renderBuild();
      } else if (item(here.id).seats && !seesBoard(x, y)) this.toast('Отсюда не видно табло: сюда не садятся', 'info'); // what the × on the chair means
      else this.toast('Вернуть можно только купленное сегодня', 'info');
      return;
    }
    if (!this.buildSel) {
      this.toast('Сначала выбери предмет в списке', 'info');
      return;
    }
    const at = anchorFor(this.buildSel, x, y);
    const ok = canPlace(st.layout, this.buildSel, at.x, at.y);
    if (ok.ok) this.buy(st, this.buildSel, at.x, at.y);
    else this.toast(ok.why ?? 'Сюда нельзя', 'warn');
  }

  /** One pick is one purchase: a second tap in the hall must not buy a second chair. */
  private buy(st: GameState, id: string, x: number, y: number): void {
    const it = item(id);
    if (st.fund < it.price) return;
    st.fund -= it.price;
    st.layout.push({ id, x, y, boughtDay: st.day });
    save(st);
    if (it.w) sfx.click();
    else sfx.chime();
    this.toast(`${it.name}: готово`, 'ok');
    this.buildSel = null;
    this.renderBuild();
    this.panelChanged();
  }

  private endEvening(): void {
    const st = this.st;
    if (!st) return;
    if (!nextDay(st)) {
      this.showFinal();
      return;
    }
    save(st);
    this.startDay(st);
  }

  private showFinal(): void {
    const st = this.st;
    if (!st) return;
    this.screen = 'final';
    save(st);
    const hist = st.history.map((d) => h('tr', {}, h('td', {}, `День ${d.day}`), h('td', {}, `${d.served} обсл.`), h('td', {}, d.left ? `ушли: ${d.left}` : '—'), h('td', {}, d.diff === 0 ? 'касса сошлась' : d.found ? 'ошибка найдена' : `разница ${fmt(d.rest ?? d.diff)}`)));
    const news = lateNews(st);
    this.setPanel(
      h(
        'div.card.final',
        {},
        h('div.kicker', {}, 'Первая неделя'),
        h('h2', {}, 'Ты — кассир!'),
        h('div.stars-move', {}, starRow(halfStars(st.stars))),
        h('p', {}, `Экзамен: ${st.examScore ?? 0} из 5 · уровень ${st.level} · фонд ${fmtSum(st.fund)}`),
        h('table', {}, ...hist),
        ...(news.length ? [h('div.kicker', {}, 'Что выяснится на следующей неделе'), ...news.map((t) => h('p.why', {}, t))] : []),
        h('p.muted', {}, 'Что будет дальше: дни пенсий, переводы из-за рубежа, второе окно и первая чужая запись в журнале.'),
        h('div.actions.col', {}, button('Отчёт о прохождении', () => this.showReport(), 'primary', { 'data-test': 'report' }), confirmButton('Начать заново', 'Точно? Эта неделя сотрётся. Нажми ещё раз', () => {
          wipe();
          this.showTitle();
        }, '', { 'data-test': 'restart' })),
      ),
    );
  }

  // ---------------- debug / autoplay (used by e2e) ----------------
  /** The right answer for the current step: lets a test press the real buttons. */
  debugSolution(): { step: string; action?: string; arg?: unknown; op?: string; ticket?: string } {
    const s = this.screen === 'shift' ? this.shift?.session : null;
    if (!s) return { step: this.screen };
    return { step: s.step.t, op: s.client.op, ticket: s.client.ticket, ...(s.solution() ?? {}) };
  }

  debugStep(): string {
    const sh = this.shift;
    const click = (sel: string): boolean => {
      const b = this.panel.querySelector(sel) as HTMLButtonElement | null;
      if (b && !b.disabled) {
        b.click();
        return true;
      }
      return false;
    };
    if (this.screen === 'title') return click('[data-test="new"]') ? 'new' : 'title';
    if (this.screen === 'morning') {
      if (click('[data-test="pw-change"]')) return 'pw';
      if (click('[data-test="torn-act"]')) return 'act';
      if (click('[data-test="torn-count"]')) return 'torn';
      if (this.panel.querySelector('[data-test="torn-count"]') && !this.tornBundleDone) return 'morning-wait';
      return click('[data-test="open"]') ? 'open' : 'morning-wait';
    }
    if (this.screen === 'shift' && sh) {
      if (click('[data-test="lunch-ok"]')) return 'lunch';
      if (click('[data-test="result-ok"]')) return 'result';
      const s = sh.session;
      if (!s) return click('[data-test="next"]') ? 'next' : 'wait';
      const sol = s.solution();
      if (!sol) return 'none';
      const api = this.panelApi(sh);
      switch (sol.action) {
        case 'greet':
          api.act(() => s.greet(sol.arg as 'uz'));
          break;
        case 'pocket':
          api.act(() => s.resolvePocket('return'));
          break;
        case 'accept':
          api.act(() => s.acceptCount());
          break;
        case 'enter':
          api.act(() => s.enter(sol.arg as string));
          break;
        case 'check':
          api.act(() => s.check(sol.arg as number | null));
          break;
        case 'choose':
          api.act(() => s.choose(sol.arg as number));
          break;
        case 'payout':
          api.act(() => s.payout(splitAmount(sol.arg as number, DENOMS, s.ledger.drawer) ?? {}));
          break;
        case 'talk':
          api.act(() => s.talk(sol.arg as number));
          break;
      }
      return sol.action;
    }
    if (this.screen === 'reconcile') {
      if (click('[data-test="recount"]')) return 'recount';
      if (click('[data-test="to-results"]')) return 'to-results';
      if (click('[data-test="not-found"]')) return 'not-found';
      return 'reconcile-wait';
    }
    if (this.screen === 'results') return click('[data-test="results-ok"]') ? 'results' : 'r';
    if (this.screen === 'evening') return click('[data-test="evening-ok"]') ? 'evening' : 'e';
    if (this.screen === 'build') return click('[data-test="build-done"]') ? 'build' : 'b';
    return this.screen;
  }
}

/** Left cell of an item placed by a tap: wide items are centred on the finger and kept inside the walls. */
function anchorFor(id: string, x: number, y: number): { x: number; y: number } {
  const w = item(id).w;
  return { x: Math.max(0, Math.min(GRID_W - w, x - Math.floor((w - 1) / 2))), y };
}

/** ": К-004", the client who comes when the button is pressed. */
function nextTicket(sh: Shift): string {
  return sh.next ? `: ${sh.next.client.ticket}` : '';
}

function sentence(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "1,2 млн", "150 тыс." */
function fmtShort(n: number): string {
  if (Math.abs(n) >= 1e6) return `${String(Math.round(n / 1e4) / 100).replace('.', ',')}\u00a0млн`;
  if (Math.abs(n) >= 1e3) return `${Math.round(n / 1e3)}\u00a0тыс.`;
  return String(n);
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Coarse device description for the report: screen size and input, nothing identifying. */
function deviceLabel(): string {
  const touch = window.matchMedia?.('(pointer: coarse)').matches ? 'сенсор' : 'мышь';
  return `${window.screen.width}×${window.screen.height}, окно ${window.innerWidth}×${window.innerHeight}, ${touch}`;
}
