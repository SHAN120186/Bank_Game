import { fingerprints, type Ledger } from './ledger';
import { roundPayout } from './money';
import type { Fingerprint, JournalLine } from './types';

/** How the evening search ended. */
export interface Reconcile {
  /** in the drawer minus in the journal, when the doors closed */
  diff: number;
  /** every sum of the difference is explained */
  found: boolean;
  /** the part nobody explained: the branch pays for it */
  rest: number;
  /** extra cash that clients promised to bring back tomorrow */
  owed: number;
}

export const CLEAN: Reconcile = { diff: 0, found: false, rest: 0, owed: 0 };

/** typed: the record is wrong, the cash is right. The others: a client left with the wrong cash. */
export type Cause = 'typed' | 'rate' | 'rateAndNotes' | 'extra' | 'short';

/** What really went wrong on a journal line; null when its money is right. */
export function causeOf(l: JournalLine): Cause | null {
  if (l.actual === l.amount) return null;
  if (l.kind === 'deposit' || l.kind === 'utility') return 'typed';
  if (l.actual > l.amount) return 'short';
  if (l.usd && l.rateUsed && l.rateUsed !== l.rateRight) return -l.actual === roundPayout(l.usd * l.rateUsed) ? 'rate' : 'rateAndNotes';
  return 'extra';
}

export const CAUSE_TEXT: Record<Cause, string> = {
  typed: 'Записали больше, чем насчитала машинка.',
  rate: 'Деньги посчитали не по тому курсу.',
  rateAndNotes: 'И курс не тот, и на подносе не та сумма.',
  extra: 'Клиенту отдали больше, чем записали.',
  short: 'Клиенту отдали меньше, чем записали.',
};

/** What the button does and what the player hears after pressing it. */
export const FIX: Record<Cause, { label: string; done: string }> = {
  typed: { label: 'Исправить запись', done: 'Запись исправлена: эти деньги никуда не пропадали.' },
  rate: { label: 'Позвонить клиенту', done: 'Клиент обещает принести лишнее завтра утром.' },
  rateAndNotes: { label: 'Позвонить клиенту', done: 'Клиент обещает принести лишнее завтра утром.' },
  extra: { label: 'Позвонить клиенту', done: 'Клиент обещает принести лишнее завтра утром.' },
  short: { label: 'Позвонить клиенту', done: 'Клиент зайдёт завтра за своими деньгами.' },
};

/** The evening search: every guilty line explains its own part of the difference. */
export class Evening {
  readonly diff: number;
  readonly lines: JournalLine[];
  private readonly booked: number;

  constructor(ledger: Ledger) {
    this.diff = ledger.diff();
    this.lines = ledger.lines;
    this.booked = ledger.expected();
  }

  /** What the drawer must hold by the journal: a corrected record changes it. */
  get expected(): number {
    return this.lines.reduce((s, l) => (l.fixed && causeOf(l) === 'typed' ? s + l.actual - l.amount : s), this.booked);
  }

  get rest(): number {
    return this.lines.reduce((r, l) => (l.fixed ? r - (l.actual - l.amount) : r), this.diff);
  }

  get owed(): number {
    return this.lines.reduce((s, l) => (l.fixed && causeOf(l) !== 'typed' ? s + Math.max(0, l.amount - l.actual) : s), 0);
  }

  /** What the unexplained part looks like. */
  hints(): Fingerprint[] {
    const list = fingerprints(this.rest, this.lines.filter((l) => !l.fixed));
    return list.length ? list : ['none'];
  }

  /** The visor narrows the search to three lines, one of them guilty. */
  visor(): number[] {
    const open = this.lines.filter((l) => l.kind !== 'vault' && !l.fixed);
    const i = open.findIndex((l) => l.actual !== l.amount);
    if (i < 0) return [];
    const from = Math.max(0, Math.min(i - 1, open.length - 3));
    return open.slice(from, from + 3).map((l) => l.id);
  }

  fix(l: JournalLine): void {
    if (causeOf(l)) l.fixed = true;
  }

  result(): Reconcile {
    return { diff: this.diff, found: this.diff !== 0 && this.rest === 0, rest: this.rest, owed: this.owed };
  }
}
