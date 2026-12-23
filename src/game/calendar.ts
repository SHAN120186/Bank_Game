import type { OpKind } from './types';

/** Working days only: day 1 = Mon 23.02.2026. */
const START = Date.UTC(2026, 1, 23);
const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

export function dayDate(day: number): Date {
  // map working day index -> calendar date, skipping weekends
  let d = new Date(START);
  let n = 1;
  while (n < day) {
    d = new Date(d.getTime() + 86400000);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return d;
}

export function fmtDate(d: Date): string {
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getUTCFullYear()}`;
}

export function dayLabel(day: number): string {
  const d = dayDate(day);
  return `${WD[d.getUTCDay()]} ${fmtDate(d).slice(0, 5)}`;
}

/** Parse dd.mm.yyyy into a comparable UTC timestamp. */
export function parseDate(s: string): number {
  const [dd, mm, yy] = s.split('.').map(Number);
  return Date.UTC(yy ?? 2000, (mm ?? 1) - 1, dd ?? 1);
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 86400000);
}

export interface DayPlan {
  day: number;
  clients: number;
  ops: OpKind[]; // operations available today
  newOp: OpKind | null; // today's novelty (first two clients get it, in the quiet hour)
  open: number; // minutes since 00:00
  close: number;
  lunch: boolean;
  terminal: boolean; // queue terminal works (false on days 1–2)
  visor: boolean;
  tornBundle: boolean;
  exam: boolean;
  task: { kind: 'langs' | 'cash'; text: string } | null;
  note: string; // one-line plan text
}

export const LAST_DAY = 5;

export function dayPlan(day: number): DayPlan {
  const base: DayPlan = {
    day,
    clients: 8,
    ops: ['deposit', 'withdraw', 'exchange', 'utility'],
    newOp: null,
    open: 9 * 60,
    close: 18 * 60,
    lunch: true,
    terminal: day >= 3,
    visor: day >= 2,
    tornBundle: false,
    exam: false,
    task: null,
    note: '',
  };
  switch (day) {
    case 1:
      return { ...base, clients: 7, ops: ['deposit', 'withdraw'], open: 12 * 60, close: 16 * 60, lunch: false, note: 'Первый день. Люди кладут деньги на карту и снимают со счёта.' };
    case 2:
      return { ...base, clients: 7, ops: ['deposit', 'withdraw', 'exchange'], newOp: 'exchange', note: 'Новое: обмен долларов. И очки-визор: подсказывают, пока есть заряд.' };
    case 3:
      return { ...base, clients: 7, newOp: 'utility', note: 'Новое: коммунальные платежи.' };
    case 4:
      return { ...base, clients: 8, tornBundle: true, task: { kind: 'langs', text: 'ответь трём клиентам на их языке' }, note: 'Новых операций нет. Утром — пачка купюр из хранилища.' };
    default:
      return { ...base, clients: 8, exam: true, task: { kind: 'cash', text: 'закрой день без недостачи' }, note: 'Пятница, конец недели. Вечером — экзамен.' };
  }
}

/** Operation norms in real seconds (star for speed). */
export const NORM: Record<OpKind, number> = {
  deposit: 35,
  withdraw: 45,
  exchange: 50,
  utility: 50,
  complaint: 40,
};

/** Base income (sum) and XP per operation at 4★. */
export const REWARD: Record<OpKind, { income: number; xp: number }> = {
  deposit: { income: 70000, xp: 40 },
  withdraw: { income: 70000, xp: 40 },
  exchange: { income: 140000, xp: 65 },
  utility: { income: 40000, xp: 40 },
  complaint: { income: 0, xp: 60 },
};

export const OP_LABEL: Record<OpKind, string> = {
  deposit: 'Взнос',
  withdraw: 'Выдача',
  exchange: 'Обмен\u00a0$',
  utility: 'Коммунальные',
  complaint: 'Жалоба',
};

/** Conditional exchange rates (game numbers, not real). */
export const USD_BUY = 12650; // bank buys USD from client
export const USD_SELL = 12750; // bank sells USD to client
