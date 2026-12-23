import { CLEAN_BONUS } from '../game/day';
import { CAUSE_TEXT, causeOf, CLEAN, Evening, FIX, type Reconcile } from '../game/evening';
import { FP_HINT, FP_LABEL } from '../game/ledger';
import { fmt, fmtSum } from '../game/money';
import { fmtClock, type Shift } from '../game/shift';
import type { JournalLine } from '../game/types';
import { glassesIcon } from './art';
import * as sfx from './audio';
import { button, confirmButton, enterLabel, h } from './dom';

const VISOR_COST = 30;

export interface RecountHost {
  toast(text: string, kind: 'ok' | 'warn' | 'bad' | 'info'): void;
  /** what the branch pays for a shortage nobody explained */
  price(shortage: number): number;
  onHint(): void;
  /** a mistake is found: it must survive a closed tab */
  onFix(): void;
  /** the screen has changed under the finger: a double tap must not press what is there now */
  onRedraw(): void;
  onDone(rec: Reconcile): void;
}

/** The evening search: the difference, what it looks like, and the journal with a replay right under the tapped line. */
export function recountView(sh: Shift, host: RecountHost): HTMLElement {
  const ev = new Evening(sh.ledger);
  const table = h('div.recount');
  const top = h('div.stack-col');
  const list = h('div.journal');
  const dock = h('div.actions.dock');
  const marked = new Set<number>();
  let open: number | null = null;

  const toResults = (rec: Reconcile): HTMLElement => button(enterLabel('К итогам'), () => host.onDone(rec), 'primary', { 'data-test': 'to-results' });
  const drawSums = (): void => {
    const rest = ev.rest;
    table.replaceChildren(
      h('div', {}, h('small', {}, 'Должно быть'), h('b', {}, fmt(ev.expected))),
      h('div', {}, h('small', {}, 'Есть в ящике'), h('b', {}, fmt(sh.ledger.actual()))),
      h(`div.${rest === 0 ? 'ok' : 'bad'}` as 'div', {}, h('small', {}, rest === ev.diff ? 'Разница' : 'Осталось найти'), h('b', { 'data-test': 'rest' }, fmt(rest))),
    );
  };

  if (ev.diff === 0) {
    drawSums();
    sfx.fanfare();
    top.append(h('div.card.ok', {}, h('h2', {}, 'Касса сошлась!'), h('p', {}, `За точный день отделению добавят ${fmtSum(CLEAN_BONUS)}.`)));
    dock.append(toResults(CLEAN));
    return h('div.stack-col', {}, table, top, dock);
  }

  const drawTop = (): void => {
    if (ev.rest === 0) {
      top.replaceChildren(h('div.card.ok', {}, h('h2', {}, 'Всё найдено!'), h('p', {}, ev.owed ? `Завтра принесут ${fmtSum(ev.owed)}. Фонд ничего не платит.` : 'Все деньги на месте. Фонд ничего не платит.')));
      return;
    }
    const canHint = sh.visorOn && sh.charge >= VISOR_COST && !ev.lines.some((l) => marked.has(l.id) && !l.fixed && causeOf(l));
    top.replaceChildren(
      h(
        'div.card',
        {},
        h('div.kicker', {}, 'На что похожа разница'),
        h('div.fps', {}, ...ev.hints().map((f) => h('div.fp', {}, h('b', {}, FP_LABEL[f]), h('small', {}, FP_HINT[f])))),
        h('p.muted', {}, 'Коснись строки журнала: увидишь, сколько было денег и сколько записано.'),
      ),
      canHint
        ? button(h('span', {}, glassesIcon(18), ` Подсветить три строки (−${VISOR_COST}% заряда)`), () => {
            sh.charge -= VISOR_COST;
            marked.clear();
            for (const id of ev.visor()) marked.add(id);
            host.onHint();
            const wrong = ev.lines.filter((l) => marked.has(l.id) && causeOf(l)).length;
            host.toast(wrong > 1 ? `Среди подсвеченных строк ошибок: ${wrong}` : 'Ошибка — в одной из подсвеченных строк', 'info');
            drawTop();
            drawList();
            list.querySelector('.hl')?.scrollIntoView({ block: 'nearest' });
            host.onRedraw(); // the button has gone, a line of the journal is in its place
          }, 'small visor-btn', { 'data-test': 'visor-lines' })
        : '',
    );
  };

  const replay = (l: JournalLine): HTMLElement => {
    const cause = causeOf(l);
    if (!cause) return h('div.card.replay', { 'data-test': 'replay' }, h('p', {}, l.replay), h('p.ok', {}, 'По деньгам здесь всё сходится.'));
    if (l.fixed) return h('div.card.replay', { 'data-test': 'replay' }, h('p', {}, l.replay), h('p.ok', {}, FIX[cause].done));
    return h(
      'div.card.replay.found',
      { 'data-test': 'replay' },
      h('p', {}, l.replay),
      h('p', {}, h('b', {}, 'Вот она! '), CAUSE_TEXT[cause], ` Разница — ${fmtSum(Math.abs(l.actual - l.amount))}.`),
      button(FIX[cause].label, () => {
        ev.fix(l);
        host.onFix();
        host.toast(FIX[cause].done, 'ok');
        if (ev.rest === 0) sfx.fanfare();
        else sfx.chime();
        open = null;
        drawAll();
        host.onRedraw();
        if (ev.rest === 0) table.scrollIntoView({ block: 'nearest' });
      }, 'primary', { 'data-test': 'fix' }),
    );
  };

  const drawList = (): void => {
    const scroller = list.closest('.panel');
    const at = scroller?.scrollTop ?? 0;
    list.replaceChildren(
      ...ev.lines.flatMap((l) => {
        const amount = l.fixed && causeOf(l) === 'typed' ? l.actual : l.amount;
        const row = h(
          `button.jline${marked.has(l.id) ? '.hl' : ''}${l.fixed ? '.done' : ''}${open === l.id ? '.open' : ''}` as 'button',
          {
            type: 'button',
            'data-test': `line-${l.id}`,
            'aria-expanded': String(open === l.id),
            onclick: () => {
              open = open === l.id ? null : l.id;
              if (open !== null && causeOf(l) && !l.fixed) sfx.chime();
              drawList();
              list.querySelector('.replay')?.scrollIntoView({ block: 'nearest' });
              host.onRedraw(); // the lines have moved: a double tap must not close this one or open its neighbour
            },
          },
          h('span.t', {}, fmtClock(l.time)),
          h('span.tk', {}, l.ticket),
          h('span.lb', {}, l.label, l.fixed ? ' ✓' : ''),
          h(`span.am.${amount >= 0 ? 'in' : 'out'}` as 'span', {}, `${amount >= 0 ? '+' : ''}${fmt(amount)}`),
        );
        return open === l.id ? [row, replay(l)] : [row];
      }),
    );
    if (scroller) scroller.scrollTop = at;
  };

  const drawDock = (): void => {
    const rest = ev.rest;
    if (rest === 0) {
      dock.replaceChildren(toResults(ev.result()));
      return;
    }
    const price = host.price(Math.max(0, -rest));
    dock.replaceChildren(
      confirmButton('Не получается найти', price ? `Точно? Из фонда возьмут ${fmtSum(price)}. Нажми ещё раз` : 'Точно? Разница останется. Нажми ещё раз', () => host.onDone(ev.result()), 'ghosty', { 'data-test': 'not-found' }),
    );
  };

  const drawAll = (): void => {
    drawSums();
    drawTop();
    drawList();
    drawDock();
  };
  sfx.bad();
  drawAll();
  return h('div.stack-col', {}, table, top, list, dock);
}
