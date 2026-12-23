import { canPlace, CATALOG, GRID_W, item, startLayout } from '../game/build';
import { dayLabel, dayPlan, LAST_DAY, OP_LABEL, USD_BUY, USD_SELL } from '../game/calendar';
import { closeDay, morningOutcomes, nextDay, type DaySummary, type Reconcile } from '../game/day';
import { FP_HINT, FP_LABEL, PRESETS } from '../game/ledger';
import { DENOMS, fmt, fmtSum, splitAmount } from '../game/money';
import { halfStars, xpForLevel } from '../game/rating';
import type { OpSession } from '../game/session';
import { fmtClock, Shift, type Outcome } from '../game/shift';
import { emptyLog, LOG_KEY, loadLog, noteBuild, saveLog, SCREEN_LABEL, STEP_LABEL, type PlayLog } from '../game/playlog';
import { load, newGame, save, wipe, type GameState } from '../game/state';
import type { JournalLine } from '../game/types';
import { faceSvg, glassesIcon, starRow } from './art';
import * as sfx from './audio';
import { button, clear, h } from './dom';
import { Hall } from './hall';
import { renderStep, ruleFor, type PanelApi } from './panel';
import { openNote, openReport } from './report';

/** Below this height (a phone browser with its address bar) the hall gives way to the queue strip. Keep in sync with style.css. */
const SHORT_SCREEN = 760;
/** A second tap this soon after a new screen appeared was meant for the old one. */
const DOUBLE_TAP_MS = 250;
const EMPTY_HALL = startLayout();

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
  private summary: DaySummary | null = null;
  private reconcile: Reconcile | null = null;
  private buildSel: string | null = null;
  private hover: { x: number; y: number } | null = null;
  private t = 0;
  private showingResult: string | null = null;
  private topKey = '';
  /** when the panel was last replaced: a fast second tap must not land on the next screen */
  private panelAt = 0;
  private view = '';
  /** rings of the waiting clients: replaces the hall on short screens while someone is at the window */
  private queue = h('div.queue-strip');
  private queueKey = '';
  private visorBtn: HTMLButtonElement | null = null;
  /** focus came from the Tab key: Enter/Space then belong to the focused button */
  private tabbing = false;
  private ruleCounted = new Set<string>();
  private tornBundleDone = false;
  timeScale = 1;
  private root: HTMLElement;
  // playtest log (local only)
  private log: PlayLog = loadLog(safeStorage()) ?? emptyLog(deviceLabel());
  private pend: { id: string; steps: Record<string, number>; sec: number; hints: number } | null = null;
  private reconStart = 0;
  private logSavedAt = 0;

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
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('pointerdown', () => (this.tabbing = false), true);
    this.panel.addEventListener(
      'click',
      (e) => {
        if (e.isTrusted && e.detail > 0 && performance.now() - this.panelAt < DOUBLE_TAP_MS) {
          e.stopPropagation();
          e.preventDefault();
        }
      },
      true,
    );
    this.hall.canvas.addEventListener('pointermove', (e) => {
      // a finger has no hover: on a phone the free cells are marked instead
      this.hover = this.screen === 'build' && e.pointerType === 'mouse' ? this.hall.cellAt(e.clientX, e.clientY) : null;
    });
    this.hall.canvas.addEventListener('pointerleave', () => (this.hover = null));
    this.hall.canvas.addEventListener('click', (e) => {
      if (this.screen !== 'build') return;
      const c = this.hall.cellAt(e.clientX, e.clientY);
      if (c) this.buildClick(c.x, c.y);
    });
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

  private onKeyDown(e: KeyboardEvent): void {
    if (document.querySelector('.modal')) return; // the note or the report is open: the game must not hear keys
    if (e.key === 'Tab') this.tabbing = true;
    if (e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement) return;
    const press = e.key === 'Enter' || e.key === ' ';
    if (e.repeat && e.key !== 'Backspace') {
      if (press) e.preventDefault(); // a held key must not confirm several screens in a row
      return;
    }
    const el = document.activeElement;
    if (press && this.tabbing && el instanceof HTMLElement && el.matches('button, summary')) return;
    if (this.keyHandler?.(e)) e.preventDefault();
    else if (e.code === 'KeyV' && this.screen === 'shift') this.useVisor();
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
    if (document.querySelector('.modal')) return; // tester's note/report is open: the game waits
    this.t += dt;
    const sh = this.shift;
    this.trackPlay(dt, sh);
    const serving = this.screen === 'shift' && !!sh?.session;
    if (this.root.classList.contains('serving') !== serving) this.root.classList.toggle('serving', serving);
    if (this.root.dataset['screen'] !== this.screen) this.root.dataset['screen'] = this.screen;
    if (sh && this.screen === 'shift') {
      sh.tick(dt * this.timeScale);
      if (sh.phase === 'over' && !sh.session && !this.showingResult) {
        this.goReconcile();
        return;
      }
      const key = sh.session ? `s|${sh.session.client.id}|${stepKey(sh.session)}` : `${sh.phase}|idle|${sh.waiting.length > 0}|${sh.doorsClosed}`;
      if (!this.showingResult && key !== this.lastKey) {
        this.lastKey = key;
        this.renderShift();
      }
      const q = this.panel.querySelector('[data-queue]');
      if (q) q.textContent = String(sh.waiting.length);
      this.renderQueue(sh);
    }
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
      allowed: sel ? (x, y) => { const a = anchorFor(sel, x, y); return canPlace(layout, sel, a.x, a.y).ok; } : null,
      boardText: sh?.current ? sh.current.client.ticket : '— — —',
      lampFixed: layout.some((p) => p.id === 'lamp'),
      t: this.t,
    });
  }

  private renderTop(): void {
    const st = this.st;
    const sh = this.shift;
    const inShift = !!sh && this.screen === 'shift';
    const clock = !st ? '' : inShift ? fmtClock(sh.clock) : this.screen === 'title' ? '' : this.screen === 'morning' ? '08:30' : fmtClock(dayPlan(st.day).close + (this.screen === 'reconcile' ? 0 : 30));
    const fund = st ? st.fund + (sh && (inShift || this.screen === 'reconcile') ? sh.results.reduce((a, r) => a + r.income, 0) : 0) : 0;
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
    while (this.toasts.children.length >= max) this.toasts.firstElementChild?.remove();
    const t = h(`div.toast.${kind}` as 'div', {}, text);
    this.toasts.append(t);
    window.setTimeout(() => t.classList.add('out'), 2600);
    window.setTimeout(() => t.remove(), 3200);
  }

  private setPanel(...children: (HTMLElement | null)[]): void {
    this.keyHandler = null;
    const s = this.screen === 'shift' ? this.shift?.session : null;
    const view = [this.screen, this.st?.day ?? 0, this.shift?.phase ?? '', s?.client.id ?? '', s?.step.t ?? '', this.showingResult ?? ''].join('|');
    if (view !== this.view) this.panelAt = performance.now(); // a redraw of the same screen keeps listening
    this.view = view;
    clear(this.panel);
    this.panel.append(...(children.filter(Boolean) as HTMLElement[]));
    this.panel.scrollTop = 0;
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
    if (this.log.playSec - this.logSavedAt > 10) this.persistLog();
  }

  private persistLog(): void {
    this.logSavedAt = this.log.playSec;
    saveLog(safeStorage(), this.log);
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
      this.log.notes.push({ day, where, text });
      this.persistLog();
      this.toast('Заметка сохранена в отчёт', 'ok');
    });
  }

  private showReport(): void {
    this.persistLog();
    openReport(this.log, () => {
      wipe();
      safeStorage()?.removeItem(LOG_KEY);
      this.log = emptyLog(deviceLabel());
      this.showTitle();
    });
  }

  /** Autosave: the finished part of the day survives a closed or reloaded tab. */
  private saveShift(): void {
    if (!this.st || !this.shift) return;
    this.st.shift = this.shift.save();
    this.st.today = this.todaysOutcomes;
    save(this.st);
  }

  // ---------------- title ----------------
  showTitle(): void {
    this.screen = 'title';
    this.shift = null;
    this.showingResult = null;
    const saved = load();
    this.st = saved;
    const calm = h('input', { type: 'checkbox', id: 'calm' }) as HTMLInputElement;
    const mute = h('input', { type: 'checkbox', id: 'mute' }) as HTMLInputElement;
    this.setPanel(
      h(
        'div.card.title-card',
        {},
        h('h1', {}, 'Касса'),
        h('p.lead', {}, 'Ты — новый кассир маленького отделения в ташкентском массиве «Ялпизобод». Считай, проверяй, помогай людям — и вечером перестраивай зал на заработанное.'),
        h('div.actions.col', {}, saved ? button(`Продолжить · день ${saved.day}`, () => this.resume(saved), 'primary', { 'data-test': 'continue' }) : null, this.newGameButton(saved, () => this.newGame(calm.checked, mute.checked))),
        this.log.clients.length || this.log.notes.length ? button('Отчёт о прохождении', () => this.showReport(), 'ghosty', { 'data-test': 'report' }) : null,
        h('label.opt', { for: 'calm' }, calm, ' Спокойный режим — очередь терпеливее, без норматива'),
        h('label.opt', { for: 'mute' }, mute, ' Без звука'),
        h('p.fine', {}, 'Прототип первой недели. Все пороги и курсы — игровые, в жизни правила длиннее. Название банка и графика — после согласования с банком.'),
        h('p.fine', { 'data-test': 'build-id' }, `Сборка ${__BUILD__}`),
      ),
    );
    this.enterPresses(saved ? '[data-test="continue"]' : '[data-test="new"]');
  }

  /** With a saved game the first tap only asks: a stray tap must not wipe someone's week. */
  private newGameButton(saved: GameState | null, start: () => void): HTMLButtonElement {
    let armed = !saved;
    const b = button('Новая игра', () => {
      if (armed) return start();
      armed = true;
      b.textContent = `Точно? День ${saved?.day ?? 1} сотрётся. Нажми ещё раз`;
      b.classList.add('danger');
      window.setTimeout(() => {
        armed = false;
        b.textContent = 'Новая игра';
        b.classList.remove('danger');
      }, 4000);
    }, saved ? '' : 'primary', { 'data-test': 'new' });
    return b;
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
    sfx.setMuted(st.muted);
    this.lastKey = '';
    if (midDay) {
      this.todaysOutcomes = st.today ?? [];
      this.shift = Shift.restore(st, midDay);
      this.screen = 'shift';
      this.toast('Продолжаем с последнего клиента', 'info');
    } else this.goEvening();
  }

  private newGame(calm: boolean, muted: boolean): void {
    wipe();
    this.log.runs++;
    this.persistLog();
    const seed = Math.floor(Math.random() * 1e9);
    const st = newGame(seed);
    st.calm = calm;
    st.muted = muted;
    this.startDay(st);
  }

  // ---------------- morning ----------------
  private startDay(st: GameState): void {
    this.st = st;
    noteBuild(this.log, __BUILD__);
    sfx.setMuted(st.muted);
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
    cards.push(h('div.card.plan', {}, h('div.kicker', {}, `Утро · ${dayLabel(st.day)}`), h('h2', {}, `День ${st.day}`), h('p', {}, plan.note), plan.task ? h('p.task', {}, 'Задача дня: ', h('b', {}, plan.task)) : null));
    for (const o of this.todaysOutcomes) cards.push(h(`div.card.outcome.${o.fund < 0 || o.score < 0 ? 'bad' : 'good'}` as 'div', {}, h('div.kicker', {}, 'Итог прошлых решений'), h('p', {}, o.text)));
    if (st.day === 1 && st.passwordChanged === null) {
      cards.push(
        h(
          'div.card.story',
          {},
          h('p', {}, 'Заместитель управляющего Бахтиёр Аброрович тепло жмёт руку: «Вот логин, пароль временный. Потом поменяешь».'),
          h('p.sys', {}, 'Система: «Смените временный пароль».'),
          h('div.choices', {}, button('Сменить сейчас', () => this.password(true), 'choice', { 'data-test': 'pw-change' }), button('Позже', () => this.password(false), 'choice ghosty', { 'data-test': 'pw-later' })),
        ),
      );
    } else {
      if (plan.tornBundle && !this.tornBundleDone) cards.push(this.tornBundleCard());
      const kinds = Object.keys(PRESETS) as (keyof typeof PRESETS)[];
      const presetBtns = kinds.map((k) =>
        button(h('span', {}, h('b', {}, PRESETS[k].label), h('small', {}, PRESETS[k].hint)), () => {
          this.preset = k;
          presetBtns.forEach((b, i) => b.classList.toggle('on', kinds[i] === k));
        }, `choice preset${this.preset === k ? ' on' : ''}`, { 'data-test': `preset-${k}` }),
      );
      cards.push(h('div.card', {}, h('div.kicker', {}, 'Набор купюр в ящик'), h('div.choices.col', {}, ...presetBtns)));
      if (plan.ops.includes('exchange')) cards.push(h('div.card', {}, h('div.kicker', {}, 'Курсы на табло (условные)'), h('p', {}, `Доллар: покупка ${fmt(USD_BUY)} · продажа ${fmt(USD_SELL)}`)));
      if (!plan.tornBundle || this.tornBundleDone) cards.push(h('div.actions.dock', {}, button('Открыть двери', () => this.openDoors(), 'primary big', { 'data-test': 'open' })));
    }
    this.setPanel(...cards);
    this.enterPresses('[data-test="open"]');
  }

  private password(change: boolean): void {
    if (!this.st) return;
    this.st.passwordChanged = change;
    if (change) {
      this.st.xp += 20;
      this.toast('Карточка «Пароль знаешь только ты» — +20 опыта', 'ok');
    } else this.toast('Система напомнит ещё раз', 'info');
    this.renderMorning();
  }

  private tornBundleCard(): HTMLElement {
    const card = h('div.card.story', {}, h('div.kicker', {}, 'Хранилище'), h('p', {}, 'Корешок 100 × 1 000 из хранилища: бандероль надорвана.'), h('p.rule', {}, 'П15. Целой бандероли верим; надорванную пересчитываем машинкой.'));
    const res = h('div');
    const lock = (): void => card.querySelectorAll<HTMLButtonElement>('.choices button').forEach((b) => (b.disabled = true));
    card.append(
      h('div.choices', {}, button('Принять по бандероли', () => {
        lock();
        res.replaceChildren(h('p.bad', {}, 'Вечером на сверке не хватит 1 000. Пересчитаем всё же машинкой.'));
        this.after(1400, () => this.tornCount(res));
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
      res.replaceChildren(h('p', {}, 'Машинка: 99 × 1 000 = 99 000. Не хватает 1 000.'), button('Составить акт и вернуть корешок', () => {
        this.tornBundleDone = true;
        this.toast('Акт составлен: недостача в корешке — не твоя', 'ok');
        if (this.st) this.st.xp += 15;
        this.renderMorning();
      }, 'primary', { 'data-test': 'torn-act' }));
      res.scrollIntoView({ block: 'nearest' });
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
    this.ghost = null;
    this.hintText = null;
    this.saveShift();
    sfx.ding();
  }

  // ---------------- shift ----------------
  private panelApi(sh: Shift): PanelApi {
    return {
      act: (fn) => {
        const s = sh.session;
        const before = s?.feedback.length ?? 0;
        fn();
        this.ghost = null;
        this.hintText = null;
        if (s) {
          for (const f of s.feedback.slice(before)) {
            this.toast(f.text, f.kind);
            if (f.kind === 'bad') sfx.bad();
            if (f.kind === 'ok') sfx.chime();
          }
        }
        this.lastKey = '';
      },
      ghost: this.ghost,
      stock: sh.ledger.drawer,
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
      this.saveShift();
      this.setPanel(
        h('div.card.lunch', {}, h('div.kicker', {}, '13:00 · Обед'), h('h2', {}, 'Сохранено'), h('p', {}, 'Мавлюда-опа: «Посиди спокойно — и твоя штука подзарядится».'), sh.visorOn ? h('p', {}, 'Визор: +30 заряда.') : null, h('div.actions', {}, button('Продолжить', () => {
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
      const next = button(h('span', {}, exam ? 'Следующая ситуация' : 'Следующий', h('kbd', {}, 'Enter')), () => {
        if (sh.callNext()) {
          sfx.ding();
          this.lastKey = '';
        }
      }, 'primary big', { 'data-test': 'next', ...(waiting || exam ? {} : { disabled: true }) });
      const info = exam
        ? h('div.card.exam', {}, h('div.kicker', {}, 'Экзамен'), h('p', {}, 'Пять ситуаций недели — по одной на каждое действие. Провалить нельзя: ошибка стоит только опыта.'))
        : h('div.card.idle', {}, h('p', {}, 'В очереди: ', h('b', { 'data-queue': '1' }, String(waiting))), waiting ? h('p.muted', {}, 'Цвет кольца над человеком — его терпение.') : h('p.muted', {}, sh.doorsClosed ? 'Двери закрыты.' : 'Зал пуст — ждём клиентов.'));
      this.setPanel(info, h('div.actions', {}, next));
      this.enterPresses('[data-test="next"]');
      return;
    }
    if (s.done) {
      this.renderResult(sh, s);
      return;
    }
    const c = s.client;
    const header = h(
      'div.client',
      {},
      faceSvg(c.person.face, 54),
      h(
        'div.who',
        {},
        h('div.who-top', {}, h('span.ticket', {}, c.ticket, c.exam ? ' · экзамен' : '', ' · ', OP_LABEL[c.op]), this.makeVisorBtn(sh)),
        h('div.bubble', {}, s.step.t === 'greet' ? s.step.line : s.request()),
      ),
    );
    const rule = ruleFor(s);
    let ruleEl: HTMLElement | null = null;
    if (rule) {
      const seen = st.rulesSeen.filter((k) => k === rule.key).length;
      const mark = `${c.id}:${rule.key}`;
      if (seen < (window.innerHeight < SHORT_SCREEN ? 2 : 5) || this.ruleCounted.has(mark)) {
        ruleEl = h('div.rule', {}, rule.text);
        if (!this.ruleCounted.has(mark)) {
          this.ruleCounted.add(mark);
          st.rulesSeen.push(rule.key);
        }
      } else ruleEl = h('details.rule.folded', {}, h('summary', {}, '?'), rule.text);
    }
    this.setGhost = null;
    this.hintEl = h('div.hint', { 'aria-live': 'polite', hidden: !this.hintText }, this.hintText ?? '');
    this.keyHandler = null;
    const widget = renderStep(s, this.panelApi(sh));
    const kh = this.keyHandler;
    this.setPanel(header, this.hintEl, ruleEl, widget);
    this.keyHandler = kh;
    this.panel.scrollTop = this.panel.scrollHeight; // if it does not fit, the work area matters more than the header
  }

  private makeVisorBtn(sh: Shift): HTMLButtonElement | null {
    this.visorBtn = sh.visorOn ? button('', () => this.useVisor(), 'visor-btn', { 'data-test': 'visor', title: 'Визор «Ойна-1»: подсказка за заряд', 'aria-label': 'Подсказка визора' }) : null;
    this.updateVisorBtn(sh);
    return this.visorBtn;
  }

  private updateVisorBtn(sh: Shift): void {
    this.visorBtn?.replaceChildren(glassesIcon(20), h('span', {}, `${Math.round(sh.charge)}%`), h('kbd', {}, 'V'));
    this.visorBtn?.classList.toggle('off', sh.charge < 10);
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
      ...(r.refused ? { refused: true } : {}),
      ...(s.client.exam ? { exam: true } : {}),
    });
    this.pend = null;
    this.persistLog();
    this.saveShift();
    const card = h(
      'div.card.result',
      {},
      h('div.kicker', {}, s.client.ticket, ' · ', OP_LABEL[s.client.op], r.refused ? ' · отказ' : ''),
      h('div.big-stars', {}, starRow(r.stars)),
      h('div.reasons', {}, ...r.reasons.map((x) => h('span.chip', {}, x))),
      h('p', {}, `+${fmtSum(r.income)} в копилку отделения · +${r.xp} опыта`),
    );
    if (r.stars >= 4) sfx.chime();
    const next = button(h('span', {}, 'Дальше', h('kbd', {}, 'Enter')), () => {
      this.showingResult = null;
      this.lastKey = '';
    }, 'primary', { 'data-test': 'result-ok' });
    this.setPanel(card, h('div.actions', {}, next));
    this.enterPresses('[data-test="result-ok"]');
  }

  private useVisor(): void {
    const sh = this.shift;
    if (!sh || !sh.session) return;
    const hint = sh.useHint();
    if (!hint) {
      this.toast(sh.visorOn ? 'Мало заряда' : 'Визора пока нет', 'info');
      return;
    }
    // shown in place: a redraw would lose the typed digits, the tray or the counted stack
    this.hintText = hint.text;
    this.ghost = hint.ghost ?? null;
    if (this.hintEl) {
      this.hintEl.textContent = hint.text;
      this.hintEl.hidden = false;
      this.hintEl.scrollIntoView({ block: 'nearest' });
    }
    this.updateVisorBtn(sh);
    if (hint.ghost) this.setGhost?.(hint.ghost);
    if (this.pend) this.pend.hints++;
  }

  // ---------------- reconciliation ----------------
  private goReconcile(): void {
    const sh = this.shift;
    if (!sh) return;
    this.screen = 'reconcile';
    this.reconcile = null;
    this.reconStart = this.log.playSec;
    const sum = sh.drawerSummary();
    const head = h('div.card', {}, h('div.kicker', {}, `${fmtClock(sh.plan.close)} · Сверка`), h('h2', {}, 'Касса против журнала'), h('p.muted', {}, 'Одно касание — машинка пересчитает весь ящик.'));
    const out = h('div');
    const btn = button('Пересчитать всё', () => {
      btn.remove();
      sfx.rustle(1.4);
      out.replaceChildren(h('p', {}, '…'));
      this.after(1400, () => this.showRecount(out, sum));
    }, 'primary big', { 'data-test': 'recount' });
    this.setPanel(head, h('div.actions', {}, btn), out);
    this.enterPresses('[data-test="recount"]');
  }

  private showRecount(out: HTMLElement, sum: { expected: number; actual: number; diff: number }): void {
    const sh = this.shift;
    if (!sh) return;
    const table = h('div.recount', {}, h('div', {}, h('small', {}, 'Должно'), h('b', {}, fmt(sum.expected))), h('div', {}, h('small', {}, 'Есть'), h('b', {}, fmt(sum.actual))), h(`div.${sum.diff === 0 ? 'ok' : 'bad'}` as 'div', {}, h('small', {}, 'Разница'), h('b', {}, sum.diff === 0 ? '0' : fmt(sum.diff))));
    if (sum.diff === 0) {
      sfx.fanfare();
      this.reconcile = { diff: 0, found: false };
      out.replaceChildren(table, h('div.card.ok', {}, h('h2', {}, 'Касса сошлась!'), h('p', {}, 'Премия «чистая касса».')), h('div.actions', {}, button('К итогам', () => this.goResults(), 'primary', { 'data-test': 'to-results' })));
      this.enterPresses('[data-test="to-results"]');
      return;
    }
    sfx.bad();
    const cands = sh.ledger.candidates();
    const highlight = new Set<number>();
    const fps = h('div.fps', {}, ...(cands.length ? cands : [{ fp: 'none' as const, lineIds: [] }]).map((c) => h('div.fp', {}, h('b', {}, FP_LABEL[c.fp]), h('small', {}, FP_HINT[c.fp]))));
    const replay = h('div.replay');
    const lines = sh.ledger.lines;
    const list = h('div.journal');
    const renderLines = (): void => {
      list.replaceChildren(
        ...lines.map((l) =>
          h(
            `button.jline${highlight.has(l.id) ? '.hl' : ''}` as 'button',
            { type: 'button', onclick: () => this.inspectLine(l, replay, sum.diff), 'data-test': `line-${l.id}` },
            h('span.t', {}, fmtClock(l.time)),
            h('span.tk', {}, l.ticket),
            h('span.lb', {}, l.label),
            h(`span.am.${l.amount >= 0 ? 'in' : 'out'}` as 'span', {}, `${l.amount >= 0 ? '+' : ''}${fmt(l.amount)}`),
          ),
        ),
      );
    };
    renderLines();
    const visor =
      sh.visorOn && sh.charge >= 30
        ? button(h('span', {}, glassesIcon(18), ' Подсказка визора (30)'), () => {
            sh.charge -= 30;
            for (const c of cands) for (const id of c.lineIds.slice(0, 3)) highlight.add(id);
            for (const l of sh.ledger.culprits()) highlight.add(l.id);
            renderLines();
          }, 'small visor-btn')
        : null;
    out.replaceChildren(
      table,
      h('div.card', {}, h('div.kicker', {}, 'Отпечатки (П13)'), fps, h('p.muted', {}, 'Коснись строки журнала — откроется повтор «поднос против поля».')),
      visor ?? '',
      list,
      replay,
      h('div.actions', {}, button('Не нашёл', () => {
        this.reconcile = { diff: sum.diff, found: false };
        this.goResults();
      }, 'ghosty', { 'data-test': 'not-found' })),
    );
  }

  private inspectLine(l: JournalLine, replay: HTMLElement, diff: number): void {
    const culprit = l.actual !== l.amount;
    if (!culprit) {
      replay.replaceChildren(h('div.card', {}, h('div.kicker', {}, `${l.ticket} · ${l.label}`), h('p', {}, `Повтор: ${l.replay}.`), h('p.ok', {}, 'Здесь всё сходится.')));
      return;
    }
    sfx.chime();
    const fixes = diff < 0 ? ['Позвонить клиенту', 'Исправительная запись'] : ['Позвонить клиенту — вернуть недоданное', 'Акт об излишке'];
    replay.replaceChildren(
      h(
        'div.card.found',
        {},
        h('div.kicker', {}, `${l.ticket} · ${l.label}`),
        h('p', {}, `Повтор: ${l.replay}.`),
        h('p', {}, h('b', {}, 'Нашёл! '), l.kind === 'exchange' ? 'Выдача посчитана не по тому курсу.' : 'В поле одна сумма, а через ящик прошла другая.'),
        h('div.choices', {}, ...fixes.map((f) => button(f, () => {
          this.reconcile = { diff, found: true };
          this.toast('Ошибка найдена — часть репутации вернётся', 'ok');
          this.goResults();
        }, 'choice', { 'data-test': 'fix' }))),
      ),
    );
  }

  // ---------------- results ----------------
  private goResults(): void {
    const st = this.st;
    const sh = this.shift;
    if (!st || !sh) return;
    const rec = this.reconcile ?? { diff: sh.ledger.diff(), found: false };
    for (const r of sh.results.filter((x) => x.left)) {
      const e = sh.entries.find((x) => x.client.id === r.clientId);
      this.log.clients.push({ day: st.day, ticket: e?.client.ticket ?? '?', op: r.op, sec: 0, steps: {}, stars: 1, reasons: [], hints: 0, slips: 0, hidden: [], noticed: false, left: true });
    }
    const dayNo = st.day;
    this.summary = closeDay(st, sh, rec, this.todaysOutcomes);
    save(st);
    this.log.days.push({ day: dayNo, served: this.summary.served, left: this.summary.left, meanStars: Math.round(this.summary.meanStars * 10) / 10, diff: rec.diff, found: rec.found, reconSec: Math.round(this.log.playSec - this.reconStart), bought: [] });
    this.persistLog();
    this.screen = 'results';
    const s = this.summary;
    const rows: [string, string][] = [
      ['Обслужено', String(s.served) + (s.refused ? ` (отказов по правилу: ${s.refused})` : '')],
      ['Ушли, не дождавшись', String(s.left)],
      ['Средняя оценка', s.meanStars.toFixed(1).replace('.', ',')],
      ['Заработано в фонд', fmtSum(s.income)],
      ['Премия', fmtSum(s.bonus) + (s.fromBonus ? ` (−${fmt(s.fromBonus)} на недостачу)` : '')],
      ['Касса', s.cleanCash ? 'сошлась · +100 000 сум и +30 опыта' : s.shortage ? `недостача ${fmt(s.shortage)}${s.fromFund ? `, из фонда ${fmt(s.fromFund)}` : ''}` : 'излишек ушёл в банк'],
      ['Опыт', `+${s.xp}`],
    ];
    const lvl = s.levelAfter > s.levelBefore ? h('p.lvl', {}, `Уровень ${s.levelAfter}!`) : null;
    this.setPanel(
      h(
        'div.card.results',
        {},
        h('div.kicker', {}, `Итоги дня ${s.day}`),
        h('div.stars-move', {}, starRow(s.starsBefore), h('span', {}, '→'), starRow(s.starsAfter)),
        h('table', {}, ...rows.map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', {}, b)))),
        h('p.muted', {}, s.hallNote),
        lvl,
        h('p.muted', {}, `Уровень ${st.level} · опыт ${st.xp}/${xpForLevel(st.level)}`),
        ...s.events.map((e) => h('p.event', {}, e)),
      ),
      h('div.actions.dock', {}, button('Дальше', () => this.goEvening(), 'primary', { 'data-test': 'results-ok' }), button('Отчёт', () => this.showReport(), 'ghosty', { 'data-test': 'report' })),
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
          h('p', {}, 'Мавлюда-опа просит принести из кладовки чайник. Там — пыльная коробка с наклейкой «Прототип. Списать. Б. А.».'),
          h('p', {}, 'Внутри лёгкие очки со светящейся линией по краю. Ты примеряешь: над чайником — «закипел». Над Мавлюдой-опой — «Сотрудник. Не сканирую».'),
          h('p', {}, 'Она смеётся: «Завтра попробуешь. Иди домой».'),
          h('div.actions', {}, button('В стройку', () => this.goBuild(), 'primary', { 'data-test': 'evening-ok' })),
        ),
      );
      this.enterPresses('[data-test="evening-ok"]');
    } else this.goBuild();
  }

  // ---------------- build ----------------
  private goBuild(): void {
    this.screen = 'build';
    this.buildSel = null;
    this.renderBuild();
  }

  private renderBuild(): void {
    const st = this.st;
    if (!st) return;
    const avail = CATALOG.filter((c) => c.fromDay <= st.day);
    const list = h(
      'div.catalog',
      {},
      ...avail.map((c) => {
        const done = c.once && st.layout.some((p) => p.id === c.id);
        const afford = st.fund >= c.price;
        return h(
          `button.cat${this.buildSel === c.id ? '.on' : ''}${!afford || done ? '.dis' : ''}` as 'button',
          { type: 'button', onclick: () => this.selectItem(c.id), 'data-test': `cat-${c.id}`, ...(done ? { disabled: true } : {}) },
          h('b', {}, c.name),
          h('small', {}, done ? 'сделано' : `${fmtShort(c.price)} · ${c.note}`),
        );
      }),
    );
    const hint = st.day === 1 ? h('p.muted', {}, 'Хватает на лампу и одно растение. Лампа сразу, растение — на клетку.') : h('p.muted', {}, 'Выбери предмет и коснись клетки. Жёлтые клетки — уют. × на стуле — оттуда не видно табло, туда не сядут. Свой предмет можно вернуть касанием.');
    this.setPanel(
      h('div.card', {}, h('div.kicker', {}, 'Стройка'), h('p', {}, 'Фонд отделения: ', h('b', {}, fmtSum(st.fund))), hint),
      list,
      h('div.actions.dock', {}, button(st.day >= LAST_DAY ? 'Итоги недели' : 'Завершить день', () => {
        this.logPurchases();
        this.endEvening();
      }, 'primary', { 'data-test': 'build-done' })),
    );
  }

  private selectItem(id: string): void {
    const st = this.st;
    if (!st) return;
    const it = item(id);
    if (st.fund < it.price) {
      this.toast('Не хватает денег в фонде', 'info');
      return;
    }
    if (it.w === 0) {
      if (!canPlace(st.layout, id, 0, 0).ok) return;
      st.fund -= it.price;
      st.layout.push({ id, x: -1, y: -1, boughtDay: st.day });
      sfx.chime();
      this.toast(`${it.name} — готово`, 'ok');
      save(st);
      this.renderBuild();
      return;
    }
    this.buildSel = this.buildSel === id ? null : id;
    this.renderBuild();
  }

  private buildClick(x: number, y: number): void {
    const st = this.st;
    if (!st) return;
    if (!this.buildSel) {
      // tap an item bought today to return it
      const idx = st.layout.findIndex((p) => {
        const it = item(p.id);
        return it.w > 0 && x >= p.x && x < p.x + it.w && y >= p.y && y < p.y + it.h;
      });
      const p = st.layout[idx];
      if (p && p.boughtDay === st.day) {
        st.layout.splice(idx, 1);
        st.fund += item(p.id).price;
        this.toast('Возвращено, деньги в фонде', 'info');
        save(st);
        this.renderBuild();
      } else if (p) this.toast('Купленное в прошлые дни остаётся', 'info');
      return;
    }
    const it = item(this.buildSel);
    ({ x, y } = anchorFor(this.buildSel, x, y));
    const ok = canPlace(st.layout, this.buildSel, x, y);
    if (!ok.ok) {
      this.toast(ok.why ?? 'нельзя', 'warn');
      return;
    }
    if (st.fund < it.price) {
      this.toast('Не хватает денег в фонде', 'info');
      return;
    }
    st.fund -= it.price;
    st.layout.push({ id: this.buildSel, x, y, boughtDay: st.day });
    sfx.click();
    if (st.fund < it.price) this.buildSel = null;
    save(st);
    this.renderBuild();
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
    const hist = st.history.map((d) => h('tr', {}, h('td', {}, `День ${d.day}`), h('td', {}, `${d.served} обсл.`), h('td', {}, d.left ? `${d.left} ушли` : '—'), h('td', {}, d.diff === 0 ? 'касса сошлась' : d.found ? 'ошибку нашёл' : `разница ${fmt(d.diff)}`)));
    this.setPanel(
      h(
        'div.card.final',
        {},
        h('div.kicker', {}, 'Первая неделя'),
        h('h2', {}, 'Ты — кассир!'),
        h('div.stars-move', {}, starRow(halfStars(st.stars))),
        h('p', {}, `Экзамен: ${st.examScore ?? 0} из 5 · уровень ${st.level} · фонд ${fmtSum(st.fund)}`),
        h('table', {}, ...hist),
        h('p.muted', {}, 'Дальше по сценарию: пенсионные дни, переводы из-за рубежа, окно «О», первая «чужая строка» в журнале. Это — в следующих прототипах.'),
        h('div.actions.col', {}, button('Отчёт о прохождении — прислать разработчикам', () => this.showReport(), 'primary', { 'data-test': 'report' }), button('Начать заново', () => {
          wipe();
          this.showTitle();
        }, '', { 'data-test': 'restart' })),
      ),
    );
  }

  // ---------------- debug / autoplay (used by e2e) ----------------
  /** The right answer for the current step: lets a test press the real buttons. */
  debugSolution(): { step: string; action?: string; arg?: unknown; op?: string } {
    const s = this.screen === 'shift' ? this.shift?.session : null;
    if (!s) return { step: this.screen };
    return { step: s.step.t, op: s.client.op, ...(s.solution() ?? {}) };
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
          api.act(() => s.payout(splitAmount(sol.arg as number, DENOMS, sh.ledger.drawer) ?? {}));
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

function stepKey(s: OpSession): string {
  const st = s.step;
  if (st.t === 'countIn') return `countIn:${st.resolved}`;
  return `${st.t}:${s.feedback.length}`;
}

function fmtShort(n: number): string {
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 2).replace('.', ',')} млн`;
  if (Math.abs(n) >= 1e3) return `${Math.round(n / 1e3)} тыс.`;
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
