import { DENOMS, fmt, notesTotal, type Notes } from '../game/money';
import { GREETING } from '../game/people';
import { hashSeed, Rng } from '../game/rng';
import type { OpSession, Step } from '../game/session';
import type { Lang } from '../game/types';
import { faceSvg, noteEl } from './art';
import * as sfx from './audio';
import { button, h } from './dom';

export interface PanelApi {
  /** run a session action, then re-render */
  act(fn: () => void): void;
  ghost: string | null;
  stock: Notes;
  /** register keyboard handler for the active widget */
  onKey(fn: ((e: KeyboardEvent) => boolean) | null): void;
}

/** One-line rule shown above the widget for the first few times (memo). */
export function ruleFor(s: OpSession): { key: string; text: string } | null {
  const st = s.step;
  const kind = s.client.data.kind;
  switch (st.t) {
    case 'greet':
      return { key: 'greet', text: 'Ответ на языке клиента — +1★. Язык слышно по приветствию.' };
    case 'countIn':
      if (st.pocket !== null && !st.resolved) return { key: 'pocket', text: 'Машинка отложила купюру в карман: «СМЕШ» — чужой номинал. Коснись кармана.' };
      return { key: 'machine', text: 'П14. Зачисляем то, что посчитала машинка, а не то, что сказали или написали.' };
    case 'enter':
      if (kind === 'deposit') return { key: 'P14', text: 'П14. В поле — сумма с табло машинки, даже если клиент говорит другое.' };
      if (kind === 'utility' && st.unit === 'digits') return { key: 'P8', text: 'П8. Набери лицевой счёт — система покажет адрес. Платим, только если адрес совпал.' };
      if (kind === 'exchange') return { key: 'usd', text: 'Введи сумму в долларах — калькулятор сам посчитает сумы.' };
      return { key: 'enter', text: 'Введи сумму, которую назвал клиент. Система покажет остаток.' };
    case 'check':
      if (kind === 'withdraw') return { key: 'P1', text: 'П1. Документ не просрочен, лицо и ФИО совпадают — значит, это владелец. Причёска, борода, очки меняются; форма лица, брови, уши и родинки — нет.' };
      return { key: 'check', text: 'Сравни строки. Не совпало — коснись строки. Всё сошлось — «Всё совпадает».' };
    case 'choose':
      return { key: 'P5', text: 'П5. Клиент сдаёт валюту — курс покупки (меньший). Покупает — курс продажи (больший).' };
    case 'payout':
      return { key: 'payout', text: 'Касание ячейки — +1 купюра, свайп вверх — +10. Итог подноса должен совпасть с полем.' };
    case 'talk':
      return { key: 'talk', text: 'Все ответы вежливые — верный тот, что решает дело и говорит, что делать дальше.' };
    default:
      return null;
  }
}

export function renderStep(s: OpSession, api: PanelApi): HTMLElement {
  const st = s.step;
  switch (st.t) {
    case 'greet':
      return greet(st, s, api);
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

function greet(st: Extract<Step, { t: 'greet' }>, s: OpSession, api: PanelApi): HTMLElement {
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
    h('div.choices', {}, ...langs.map((l, i) => button(h('span', {}, h('kbd', {}, String(i + 1)), GREETING[l]), () => api.act(() => s.greet(l)), 'choice', { 'data-test': `greet-${l}` }))),
    h('div.muted', {}, 'Клиент сказал: «', st.line, '»'),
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
  let counted = false;
  const run = (): void => {
    if (counted) return;
    counted = true;
    stack.classList.add('feeding');
    sfx.rustle(1.1);
    display.textContent = '…';
    window.setTimeout(() => {
      sfx.click();
      display.textContent = s.machineReading();
      stack.classList.add('gone');
      if (st.pocket !== null && !st.resolved) {
        pocket.append(
          h('div.pocket-card', {}, h('span.code', {}, 'СМЕШ'), noteEl(st.pocket), h('span', {}, 'чужой номинал')),
          h('div.choices', {}, button('Вернуть клиенту', () => api.act(() => s.resolvePocket('return')), 'choice', { 'data-test': 'pocket-return' }), button('Добавить к взносу', () => api.act(() => s.resolvePocket('add')), 'choice ghosty', { 'data-test': 'pocket-add' })),
        );
      } else {
        actions.append(button('Принять', () => api.act(() => s.acceptCount()), 'primary', { 'data-test': 'accept' }));
      }
    }, 1100);
  };
  if (st.resolved && st.pocket !== null) {
    // second render after the pocket was resolved
    counted = true;
    stack.classList.add('gone');
    display.textContent = s.machineReading();
    actions.append(button('Принять', () => api.act(() => s.acceptCount()), 'primary', { 'data-test': 'accept' }));
  } else {
    actions.append(button(h('span', {}, 'В машинку ', h('kbd', {}, 'Пробел')), run, 'primary', { 'data-test': 'feed' }));
    stack.addEventListener('click', run);
  }
  api.onKey((e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      const b = actions.querySelector('button');
      if (b) (b as HTMLButtonElement).click();
      return true;
    }
    return false;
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
    if (st.preview) preview.textContent = st.preview(v);
  };
  const press = (k: string): void => {
    sfx.click();
    if (k === '⌫') v = v.slice(0, -1);
    else if (k === '000') v = (v + '000').slice(0, st.maxLen);
    else if (v.length < st.maxLen) v = (v === '0' ? '' : v) + k;
    update();
  };
  const submit = (): void => {
    if (!v) return;
    api.act(() => s.enter(v));
  };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', st.unit === 'digits' ? '' : '000', '0', '⌫'];
  const pad = h('div.keypad', {}, ...keys.map((k) => (k ? button(k, () => press(k), 'key', { 'data-key': k }) : h('span'))));
  const back = pad.querySelector('[data-key="⌫"]');
  if (back) {
    let timer = 0;
    back.addEventListener('pointerdown', () => {
      timer = window.setTimeout(() => {
        v = '';
        update();
      }, 600);
    });
    back.addEventListener('pointerup', () => window.clearTimeout(timer));
  }
  api.onKey((e) => {
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('⌫');
    else if (e.key === 'Enter') submit();
    else return false;
    return true;
  });
  update();
  const src = h(`div.source.${st.sourceKind}` as 'div', {}, st.source);
  return h(
    'div.widget.enter',
    {},
    h('div.w-title', {}, st.title),
    src,
    st.info ? h('div.info', {}, st.info) : null,
    h('div.field-wrap', {}, ghost, field, h('span.unit', {}, st.unit === 'sum' ? 'сум' : st.unit === 'usd' ? '$' : '')),
    preview,
    pad,
    h('div.actions', {}, button(h('span', {}, 'Готово ', h('kbd', {}, 'Enter')), submit, 'primary', { 'data-test': 'enter-ok' })),
  );
}

function formatVal(v: string, unit: 'sum' | 'usd' | 'digits'): string {
  if (unit === 'digits') return v.replace(/(\d{2})(\d{0,3})(\d{0,3})/, (_m, a: string, b: string, c: string) => [a, b, c].filter(Boolean).join(' '));
  return fmt(Number(v));
}

function check(st: Extract<Step, { t: 'check' }>, s: OpSession, api: PanelApi): HTMLElement {
  let sel: number | null = null;
  const rows = st.rows.map((r, i) => {
    const left = r.leftFace ? faceSvg(r.leftFace, 76, 'photo') : h('span.val', {}, r.left);
    const right = r.rightFace ? faceSvg(r.rightFace, 76, 'live') : h('span.val', {}, r.right);
    const row = h(
      'button.check-row',
      { type: 'button', 'data-test': `row-${i}` },
      h('span.row-label', {}, r.label),
      h('span.cell', {}, h('small', {}, r.leftFace ? 'документ' : s.client.data.kind === 'complaint' ? 'квитанция' : s.client.data.kind === 'utility' ? 'квитанция' : 'документ'), left),
      h('span.cell', {}, h('small', {}, r.rightFace ? 'у окна' : s.client.data.kind === 'complaint' ? 'журнал' : 'система'), right),
    );
    row.addEventListener('click', () => {
      sel = sel === i ? null : i;
      rows.forEach((x, j) => x.classList.toggle('flag', j === sel));
      ok.textContent = sel === null ? 'Всё совпадает' : 'Здесь несовпадение';
      ok.classList.toggle('warn', sel !== null);
    });
    return row;
  });
  const ok = button('Всё совпадает', () => api.act(() => s.check(sel)), 'primary', { 'data-test': 'check-ok' });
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
  return h('div.widget.check', {}, h('div.w-title', {}, st.title), h('div.rows', {}, ...rows), h('div.actions', {}, ok));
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

function payout(st: Extract<Step, { t: 'payout' }>, s: OpSession, api: PanelApi): HTMLElement {
  const tray: Notes = {};
  const total = h('div.tray-total');
  const trayEl = h('div.tray');
  const give = button('Отдать клиенту', () => api.act(() => s.payout(tray)), 'primary', { 'data-test': 'give' });
  const cells = new Map<number, HTMLElement>();
  const refresh = (): void => {
    const t = notesTotal(tray);
    total.textContent = `${fmt(t)} / ${fmt(st.target)}`;
    total.classList.toggle('match', t === st.target);
    total.classList.toggle('over', t > st.target);
    trayEl.replaceChildren(
      ...Object.entries(tray)
        .filter(([, c]) => (c ?? 0) > 0)
        .sort((a, b) => Number(b[0]) - Number(a[0]))
        .map(([d, c]) => h('button.tray-item', { type: 'button', onclick: () => add(Number(d), -1), title: 'убрать одну' }, noteEl(Number(d), false, 'mini'), h('b', {}, `× ${c}`))),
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
    const max = api.stock[d] ?? 0;
    const next = Math.max(0, Math.min(max, cur + n));
    if (next !== cur) sfx.click();
    tray[d] = next;
    refresh();
  };
  const grid = h('div.drawer');
  for (const d of [...DENOMS].reverse()) {
    const cell = h('button.cell-note', { type: 'button', 'data-denom': String(d) }, noteEl(d, false, 'mini'), h('span.stock', {}, '0'));
    let y0 = 0;
    let moved = false;
    cell.addEventListener('pointerdown', (e) => {
      y0 = e.clientY;
      moved = false;
    });
    cell.addEventListener('pointerup', (e) => {
      if (y0 - e.clientY > 25) {
        moved = true;
        add(d, 10);
      }
    });
    cell.addEventListener('click', () => {
      if (!moved) add(d, 1);
    });
    cell.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      add(d, 10);
    });
    cells.set(d, cell);
    grid.append(cell);
  }
  const clearBtn = button('Очистить', () => {
    for (const k of Object.keys(tray)) delete tray[Number(k)];
    refresh();
  }, 'small ghosty');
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
    h('div.w-title', {}, st.title, st.request ? h('span.req', {}, ` · ${st.request}`) : null),
    h('div.tray-head', {}, h('span', {}, 'Поднос'), total, clearBtn),
    trayEl,
    grid,
    h('div.muted', {}, 'Касание — +1, свайп вверх или правая кнопка — +10, касание купюры на подносе — −1'),
    h('div.actions', {}, give),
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
