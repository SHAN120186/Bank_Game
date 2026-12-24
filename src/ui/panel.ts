import { DENOMS, fmt, notesTotal, type Notes } from '../game/money';
import { REPLY } from '../game/people';
import { hashSeed, Rng } from '../game/rng';
import type { OpSession, Step } from '../game/session';
import type { Lang } from '../game/types';
import { faceSvg, noteEl } from './art';
import * as sfx from './audio';
import { button, enterLabel, h, onTap, quickButton, steady } from './dom';

export interface PanelApi {
  /** run a session action, then re-render */
  act(fn: () => void): void;
  ghost: string | null;
  stock: Notes;
  /** register keyboard handler for the active widget */
  onKey(fn: ((e: KeyboardEvent) => boolean) | null): void;
  /** register a receiver for the visor's "ghost" value (shown in place, without a redraw) */
  onGhost(fn: (v: string) => void): void;
}

/** One-line rule shown above the widget for the first few times (memo). */
export function ruleFor(s: OpSession): { key: string; text: string; always?: boolean } | null {
  const st = s.step;
  const kind = s.client.data.kind;
  switch (st.t) {
    case 'greet':
      return { key: 'greet', text: 'Ответь на языке, на котором клиент поздоровался: +1★.' };
    case 'countIn':
      return { key: 'machine', text: 'Верим тому, что насчитала машинка, а не тому, что сказал клиент.' };
    case 'enter':
      // two different sums on the screen: without the rule a beginner cannot know whom to believe
      if (kind === 'deposit') return { key: 'P14', text: 'Введи то, что показала машинка, даже если клиент говорит другое.', always: !!s.client.data.claimed };
      if (kind === 'utility' && st.unit === 'digits') return { key: 'P8', text: 'Набери лицевой счёт — появится адрес. Он должен быть как в квитанции.' };
      if (kind === 'utility') return { key: 'bill', text: 'Введи сумму, которая указана в квитанции.' };
      if (kind === 'exchange') return { key: 'usd', text: 'Введи, сколько долларов насчитала машинка: сумы посчитаются сами.' };
      return { key: 'enter', text: 'Введи сумму, которую назвал клиент, — не больше остатка.' };
    case 'check':
      // comes back on day 2, when the first document with a date in the past is brought
      if (kind === 'withdraw') return { key: s.day === 1 ? 'P1' : 'P1-2', text: 'Сверь лицо и имя. Срок не вышел? Волосы, платок, шапка, борода и очки меняются. Форма лица, брови и родинки\u00a0— нет.' };
      return { key: 'check', text: 'Сравни левую и правую часть каждой строки.' };
    case 'choose':
      return { key: 'P5', text: 'Клиент сдаёт доллары — банк их покупает. Нужен курс «Покупка», он меньше.' };
    case 'payout':
      return { key: 'payout', text: 'Коснись купюры — она ляжет на поднос. Коснись на подносе — вернётся. Много — «по 10». Нужная сумма — справа вверху.' };
    case 'talk':
      return { key: 'talk', text: 'Хороший ответ вежлив и говорит, что делать дальше.' };
    default:
      return null;
  }
}

export function renderStep(s: OpSession, api: PanelApi): HTMLElement {
  const st = s.step;
  switch (st.t) {
    case 'greet':
      return greet(s, api);
    case 'countIn':
      return countIn(st, s, api);
    case 'enter':
      return enter(st, s, api);
    case 'check':
      return check(st, s, api);
    case 'choose':
      return choose(st, s, api);
    case 'payout':
      return payout(st, s, api);
    case 'talk':
      return talk(st, s, api);
    default:
      return h('div');
  }
}

function greet(s: OpSession, api: PanelApi): HTMLElement {
  const langs: Lang[] = ['uz', 'ru', 'en'];
  api.onKey((e) => {
    const i = ['1', '2', '3'].indexOf(e.key);
    if (i < 0) return false;
    const l = langs[i];
    if (l) api.act(() => s.greet(l));
    return true;
  });
  return h(
    'div.widget',
    {},
    h('div.w-title', {}, 'Поздоровайся'),
    h('div.choices', {}, ...langs.map((l, i) => button(h('span', {}, h('kbd', {}, String(i + 1)), REPLY[l]), () => api.act(() => s.greet(l)), 'choice', { 'data-test': `greet-${l}` }))),
  );
}

function countIn(st: Extract<Step, { t: 'countIn' }>, s: OpSession, api: PanelApi): HTMLElement {
  const box = h('div.widget.count');
  const stack = h('div.stack');
  const notes = Object.entries(st.notes).flatMap(([d, c]) => Array.from({ length: Math.min(c ?? 0, 6) }, () => Number(d)));
  notes.forEach((d, i) => {
    const n = noteEl(d, st.usd);
    n.style.setProperty('--i', String(i));
    stack.append(n);
  });
  const display = h('div.machine-display', {}, '— — —');
  const machine = h('div.machine', {}, h('div.machine-top', {}, 'СЧЁТНАЯ МАШИНКА'), display);
  const pocket = h('div.pocket');
  const actions = h('div.actions');
  // one main button at a time: feed -> accept (Space and Enter always press the one that is shown)
  const showAccept = (): void => {
    display.textContent = s.machineReading();
    stack.classList.add('gone');
    actions.replaceChildren(button(enterLabel('Принять'), () => api.act(() => s.acceptCount()), 'primary', { 'data-test': 'accept' }));
  };
  const showPocket = (d: number): void => {
    display.textContent = s.machineReading();
    stack.classList.add('gone');
    actions.replaceChildren();
    pocket.append(
      h('div.pocket-card', {}, noteEl(d), h('span', {}, 'Купюра другого номинала — похоже, попала случайно.')),
      h(
        'div.choices',
        {},
        button(h('span', {}, h('kbd', {}, '1'), 'Вернуть клиенту'), () => api.act(() => s.resolvePocket('return')), 'choice', { 'data-test': 'pocket-return' }),
        button(h('span', {}, h('kbd', {}, '2'), 'Добавить к взносу'), () => api.act(() => s.resolvePocket('add')), 'choice', { 'data-test': 'pocket-add' }),
      ),
    );
    pocket.scrollIntoView({ block: 'nearest' });
  };
  const run = (): void => {
    if (!feed.isConnected || feed.disabled) return;
    feed.disabled = true;
    feed.textContent = 'Считает…';
    stack.classList.add('feeding');
    sfx.rustle(1.1);
    display.textContent = '…';
    window.setTimeout(() => {
      sfx.click();
      if (st.pocket !== null && !st.resolved) showPocket(st.pocket);
      else showAccept();
    }, 1100);
  };
  const feed = button(h('span', {}, 'В машинку ', h('kbd', {}, 'Пробел')), run, 'primary', { 'data-test': 'feed' });
  stack.addEventListener('click', (e) => {
    e.preventDefault(); // Safari takes such a tap for its own: the next one does not zoom the page
    run();
  });
  if (st.resolved && st.pocket !== null) showAccept(); // second render, after the pocket was resolved
  else actions.append(feed);
  api.onKey((e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      actions.querySelector('button')?.click();
      return true;
    }
    const pick = e.key === '1' ? 'pocket-return' : e.key === '2' ? 'pocket-add' : null;
    const b = pick ? pocket.querySelector<HTMLButtonElement>(`[data-test="${pick}"]`) : null;
    b?.click();
    return !!b;
  });
  box.append(h('div.w-title', {}, st.title), h('div.count-row', {}, stack, machine), pocket, actions);
  return box;
}

function enter(st: Extract<Step, { t: 'enter' }>, s: OpSession, api: PanelApi): HTMLElement {
  let v = '';
  const field = h('div.field', { 'data-test': 'field' });
  const ghost = h('div.ghost', {}, api.ghost ? formatVal(api.ghost, st.unit) : '');
  const preview = h('div.preview');
  const update = (): void => {
    field.textContent = v ? formatVal(v, st.unit) : '';
    field.classList.toggle('empty', !v);
    ok.disabled = !v;
    if (st.preview) preview.textContent = st.preview(v);
  };
  const press = (k: string): void => {
    sfx.click();
    if (k === '⌫') v = v.slice(0, -1);
    else v = (v + k).slice(0, st.maxLen);
    if (st.unit !== 'digits') v = v.replace(/^0+/, ''); // a sum never starts with zero, an account number may
    update();
  };
  const submit = (): void => {
    if (!v) return;
    api.act(() => s.enter(v));
  };
  // digits on the left, a column of actions on the right: the whole step fits a phone screen
  const keys = ['1', '2', '3', '⌫', '4', '5', '6', ...(st.unit === 'digits' ? [] : ['000']), '7', '8', '9', '0'];
  const pad = h(`div.keypad${st.unit === 'digits' ? '.short' : ''}` as 'div', {}, ...keys.map((k) => quickButton(k, () => press(k), `key${k === '⌫' ? ' del' : k === '000' ? ' zeros' : k === '0' ? ' zero' : ''}`, { 'data-key': k, ...(k === '⌫' ? { 'aria-label': 'Стереть' } : {}) })));
  const back = pad.querySelector('[data-key="⌫"]');
  if (back) {
    let timer = 0;
    back.addEventListener('pointerdown', () => {
      window.clearTimeout(timer); // a second finger on it
      timer = window.setTimeout(() => {
        v = '';
        update();
      }, 600);
    });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) back.addEventListener(ev, () => window.clearTimeout(timer));
  }
  const ok = quickButton(enterLabel('Готово'), submit, 'primary key-ok', { 'data-test': 'enter-ok' });
  pad.append(ok);
  api.onGhost((g) => (ghost.textContent = formatVal(g, st.unit)));
  api.onKey((e) => {
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('⌫');
    else if (e.key === 'Enter') submit();
    else return e.key === ' '; // Space must not press the key that was clicked last
    return true;
  });
  update();
  // what the client asks for is already in the bubble above: do not say it twice
  const src = st.sourceKind === 'speech' ? null : h(`div.source.${st.sourceKind}` as 'div', {}, st.source);
  const rate = backToRate(s, api, 'small', `← ${st.info ?? 'Курс'}`); // the chosen rate is the way back to it
  return h(
    'div.widget.enter',
    {},
    h('div.w-title', {}, st.title),
    rate ? h('div.source-row', {}, src ?? '', rate) : src,
    st.info && !rate ? h('div.info', {}, st.info) : null,
    h('div.field-wrap', {}, ghost, field, h('span.unit', {}, st.unit === 'sum' ? 'сум' : st.unit === 'usd' ? '$' : '')),
    st.preview ? preview : null,
    pad,
  );
}

function formatVal(v: string, unit: 'sum' | 'usd' | 'digits'): string {
  if (unit === 'digits') return v.replace(/(\d{2})(\d{0,3})(\d{0,3})/, (_m, a: string, b: string, c: string) => [a, b, c].filter(Boolean).join(' '));
  return fmt(Number(v));
}

/** Long words get a place for the hyphen: a narrow phone must not cut them between two random letters. «кв. 41» stays in one piece. */
const soft = (s: string): string => s.replace(/(Электро|Ремеслен|Абрико|Грана|Родни)(?=[а-я]{4})/g, '$1\u00ad').replace('кв. ', 'кв.\u00a0');

// "in order", not "the same": the date in a document and today's date are never the same
const FINE = 'Всё в порядке';
const DOUBT = 'Что-то не так — коснись строки.';

function check(st: Extract<Step, { t: 'check' }>, s: OpSession, api: PanelApi): HTMLElement {
  let sel: number | null = null;
  const rows = st.rows.map((r, i) => {
    const left = r.leftFace ? faceSvg(r.leftFace, 76, 'photo') : h('span.val', {}, soft(r.left));
    const right = r.rightFace ? faceSvg(r.rightFace, 76, 'live') : h('span.val', {}, soft(r.right));
    const row = h(
      'button.check-row',
      { type: 'button', 'data-test': `row-${i}` },
      h('span.row-label', {}, h('kbd', {}, String(i + 1)), r.label),
      h('span.cell', {}, h('small', {}, r.leftFace ? 'документ' : s.client.data.kind === 'complaint' ? 'квитанция' : s.client.data.kind === 'utility' ? 'квитанция' : 'документ'), left),
      h('span.cell', {}, h('small', {}, r.rightFace ? 'у окна' : s.client.data.kind === 'complaint' ? 'журнал' : 'система'), right),
    );
    row.addEventListener('click', () => touch(i));
    return row;
  });
  const pick = (i: number | null): void => {
    sel = i;
    rows.forEach((x, j) => x.classList.toggle('flag', j === sel));
    ok.replaceChildren(enterLabel(sel === null ? FINE : 'Здесь что-то не так'));
    ok.classList.toggle('warn', sel !== null);
    tip.textContent = sel === null ? DOUBT : 'Коснись ещё раз — отметка снимется.';
  };
  const touch = steady((i: number) => pick(sel === i ? null : i));
  const tip = h('small', {}, DOUBT);
  const ok = button(enterLabel(FINE), () => {
    const flagged = sel;
    pick(null); // if the game asks to look again, the choice starts anew
    api.act(() => s.check(flagged));
  }, 'primary', { 'data-test': 'check-ok' });
  api.onKey((e) => {
    if (e.key === 'Enter') {
      ok.click();
      return true;
    }
    const n = Number(e.key);
    if (n >= 1 && n <= rows.length) {
      rows[n - 1]?.click();
      return true;
    }
    return false;
  });
  return h('div.widget.check', {}, h('div.w-title', {}, st.title, ' ', tip), h('div.rows', {}, ...rows), h('div.actions', {}, ok));
}

function choose(st: Extract<Step, { t: 'choose' }>, s: OpSession, api: PanelApi): HTMLElement {
  api.onKey((e) => {
    const i = Number(e.key) - 1;
    if (i >= 0 && i < st.options.length) {
      api.act(() => s.choose(i));
      return true;
    }
    return false;
  });
  return h(
    'div.widget.choose',
    {},
    h('div.w-title', {}, st.title),
    h('div.quote', {}, st.prompt),
    h('div.cards', {}, ...st.options.map((o, i) => h('button.card-opt', { type: 'button', onclick: () => api.act(() => s.choose(i)), 'data-test': `opt-${i}` }, h('kbd', {}, String(i + 1)), h('b', {}, o.label), h('small', {}, o.sub)))),
  );
}

/** A slip of the finger on the two rate cards must not cost the evening. */
function backToRate(s: OpSession, api: PanelApi, cls: string, label = '← Курс'): HTMLElement | null {
  return s.rateChosen ? button(label, () => api.act(() => s.rechooseRate()), `ghosty ${cls}`, { 'data-test': 'rechoose', title: 'Вернуться и выбрать другой курс' }) : null;
}

function payout(st: Extract<Step, { t: 'payout' }>, s: OpSession, api: PanelApi): HTMLElement {
  const tray: Notes = {};
  let by = 1; // notes per tap: 1 or 10
  const total = h('div.tray-total');
  const trayEl = h('div.tray');
  const give = quickButton(enterLabel('Отдать клиенту'), () => api.act(() => s.payout(tray)), 'primary', { 'data-test': 'give' });
  const cells = new Map<number, HTMLElement>();
  const refresh = (): void => {
    const t = notesTotal(tray);
    total.textContent = `${fmt(t)} / ${fmt(st.target)}`;
    total.classList.toggle('match', t === st.target);
    total.classList.toggle('over', t > st.target);
    give.disabled = t === 0; // an empty tray is always a slip of the finger
    trayEl.replaceChildren(
      ...Object.entries(tray)
        .filter(([, c]) => (c ?? 0) > 0)
        .sort((a, b) => Number(b[0]) - Number(a[0]))
        .map(([d, c]) => h('button.tray-item', { type: 'button', onclick: () => add(Number(d), -by), title: 'Убрать с подноса', 'data-tray': d }, noteEl(Number(d), false, 'mini'), h('b', {}, `× ${c}`))),
    );
    for (const [d, el] of cells) {
      const left = (api.stock[d] ?? 0) - (tray[d] ?? 0);
      const cnt = el.querySelector('.stock');
      if (cnt) cnt.textContent = String(left);
      el.classList.toggle('empty', left <= 0);
    }
  };
  const add = (d: number, n: number): void => {
    const cur = tray[d] ?? 0;
    const next = Math.max(0, Math.min(api.stock[d] ?? 0, cur + n));
    if (next === cur) return;
    sfx.click();
    tray[d] = next;
    refresh();
  };
  const grid = h('div.drawer');
  for (const d of [...DENOMS].reverse()) {
    const cell = h('button.cell-note', { type: 'button', 'data-denom': String(d) }, noteEl(d, false, 'mini'), h('span.stock', {}, '0'));
    let touch = false;
    cell.addEventListener('pointerdown', (e) => (touch = e.pointerType !== 'mouse'));
    onTap(cell, () => add(d, by));
    cell.addEventListener('contextmenu', (e) => {
      e.preventDefault(); // right button: +10 (a long press on a phone does nothing)
      if (!touch) add(d, 10);
    });
    cells.set(d, cell);
    grid.append(cell);
  }
  const steps = [1, 10].map((n) =>
    quickButton(`по ${n}`, () => {
      by = n;
      steps.forEach((b, i) => {
        b.classList.toggle('on', [1, 10][i] === n);
        b.setAttribute('aria-pressed', String([1, 10][i] === n));
      });
    }, `seg${n === 1 ? ' on' : ''}`, { 'data-test': `by-${n}`, 'aria-pressed': String(n === 1) }),
  );
  const clearBtn = quickButton('Очистить', () => {
    for (const k of Object.keys(tray)) delete tray[Number(k)];
    refresh();
  }, 'small ghosty', { 'data-test': 'tray-clear' });
  const retype = s.client.data.kind === 'withdraw' ? button('← Сумма', () => api.act(() => s.retypeSum()), 'ghosty side', { 'data-test': 'retype', title: 'Вернуться и исправить сумму' }) : backToRate(s, api, 'side');
  api.onKey((e) => {
    if (e.key === 'Enter') {
      give.click();
      return true;
    }
    return false;
  });
  refresh();
  return h(
    'div.widget.payout',
    {},
    h('div.tray-head', {}, h('span.w-title', {}, st.title), total),
    trayEl,
    h('div.by', {}, h('span.muted', {}, 'Класть'), ...steps, clearBtn),
    grid,
    h('div.actions', {}, retype, give),
  );
}

function talk(st: Extract<Step, { t: 'talk' }>, s: OpSession, api: PanelApi): HTMLElement {
  // shuffle the order per client so the right answer is not always first
  const order = st.options.map((_, i) => i);
  const rng = new Rng(hashSeed(s.client.id, st.line));
  rng.shuffle(order);
  api.onKey((e) => {
    const i = Number(e.key) - 1;
    const orig = order[i];
    if (orig !== undefined) {
      api.act(() => s.talk(orig));
      return true;
    }
    return false;
  });
  return h(
    'div.widget.talk',
    {},
    h('div.quote', {}, st.line),
    h('div.choices.col', {}, ...order.map((orig, i) => button(h('span', {}, h('kbd', {}, String(i + 1)), st.options[orig] ?? ''), () => api.act(() => s.talk(orig)), 'choice left', { 'data-test': `talk-${orig}` }))),
  );
}
