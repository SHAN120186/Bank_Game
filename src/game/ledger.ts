import { addNotes, countNotes, DENOMS, fmt, notesTotal, splitAmount, type Notes } from './money';
import type { Fingerprint, JournalLine } from './types';

/** Morning cash presets (week 1: only sums). */
export const PRESETS: Record<'normal' | 'small' | 'large', { label: string; hint: string; notes: Notes }> = {
  normal: {
    label: 'Обычный',
    hint: 'на обычный день',
    notes: { 1000: 40, 2000: 30, 5000: 40, 10000: 40, 20000: 30, 50000: 60, 100000: 60, 200000: 120 },
  },
  small: {
    label: 'Мелкие купюры',
    hint: 'пенсии, коммунальные, сдача',
    notes: { 1000: 80, 2000: 60, 5000: 100, 10000: 80, 20000: 60, 50000: 60, 100000: 30, 200000: 60 },
  },
  large: {
    label: 'Крупные',
    hint: 'крупные выдачи',
    notes: { 1000: 20, 2000: 20, 5000: 20, 10000: 20, 20000: 20, 50000: 40, 100000: 80, 200000: 200 },
  },
};

/** A bundle from the vault: 100 notes of one value under a paper band (rule П15). */
export const BUNDLE = 100;
/** A payout should not need more notes than this when the vault can help. */
export const MAX_PAYOUT_NOTES = 60;

export interface LedgerSave {
  drawer: Notes;
  usd: Notes;
  start: number;
  lines: JournalLine[];
}

export class Ledger {
  drawer: Notes;
  usd: Notes = {};
  readonly start: number;
  lines: JournalLine[] = [];
  private seq = 0;

  constructor(start: Notes) {
    this.drawer = { ...start };
    this.start = notesTotal(start);
  }

  save(): LedgerSave {
    return { drawer: this.drawer, usd: this.usd, start: this.start, lines: this.lines };
  }
  static restore(s: LedgerSave): Ledger {
    const l = new Ledger({});
    l.drawer = { ...s.drawer };
    l.usd = { ...s.usd };
    (l as { start: number }).start = s.start;
    l.lines = s.lines.map((x) => ({ ...x }));
    l.seq = l.lines.reduce((m, x) => Math.max(m, x.id), 0);
    return l;
  }

  receive(notes: Notes): void {
    this.drawer = addNotes(this.drawer, notes, 1);
  }
  pay(notes: Notes): void {
    this.drawer = addNotes(this.drawer, notes, -1);
  }
  receiveUsd(notes: Notes): void {
    this.usd = addNotes(this.usd, notes, 1);
  }

  /**
   * Make sure `amount` can be put on the tray from the drawer with a sane number of notes.
   * If it cannot, the vault sends whole bundles and the journal gets a line that balances itself.
   * Returns what was brought, or null when the drawer copes on its own.
   */
  topUp(amount: number, time: number): Notes | null {
    const ideal = splitAmount(amount, DENOMS);
    if (!ideal) return null;
    const own = splitAmount(amount, DENOMS, this.drawer);
    if (own && countNotes(own) <= Math.max(MAX_PAYOUT_NOTES, countNotes(ideal))) return null;
    const brought: Notes = {};
    for (const [k, need] of Object.entries(ideal)) {
      const lack = (need ?? 0) - Math.max(0, this.drawer[Number(k)] ?? 0);
      if (lack > 0) brought[Number(k)] = Math.ceil(lack / BUNDLE) * BUNDLE;
    }
    const sum = notesTotal(brought);
    this.receive(brought);
    this.record({ time, ticket: '—', name: 'Хранилище', kind: 'vault', label: 'Подкрепление из хранилища', amount: sum, actual: sum, replay: `принято ${bundlesText(brought)}, бандероли целые` });
    return brought;
  }

  /** Exact notes for an amount, taken from what is really in the drawer. */
  take(amount: number, time: number): Notes {
    this.topUp(amount, time);
    const notes = splitAmount(amount, DENOMS, this.drawer) ?? {};
    this.pay(notes);
    return notes;
  }

  record(line: Omit<JournalLine, 'id'>): JournalLine {
    const l: JournalLine = { ...line, id: ++this.seq };
    this.lines.push(l);
    return l;
  }

  expected(): number {
    return this.start + this.lines.reduce((s, l) => s + l.amount, 0);
  }
  actual(): number {
    return notesTotal(this.drawer);
  }
  diff(): number {
    return this.actual() - this.expected();
  }

  /** Which journal lines fit the discrepancy, per fingerprint (rule П13). */
  candidates(): { fp: Fingerprint; lineIds: number[] }[] {
    return fingerprints(this.diff(), this.lines);
  }

  /** The line that really caused the difference (actual != amount). */
  culprits(): JournalLine[] {
    return this.lines.filter((l) => l.actual !== l.amount);
  }
}

/** "100 × 200 000 и 100 × 1 000" */
export function bundlesText(n: Notes): string {
  return Object.entries(n)
    .map(([d, c]) => [Number(d), c ?? 0] as const)
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[0] - a[0])
    .map(([d, c]) => `${c} × ${fmt(d)}`)
    .join(' и ');
}

export function fingerprints(diff: number, all: JournalLine[]): { fp: Fingerprint; lineIds: number[] }[] {
  if (diff === 0) return [];
  const d = Math.abs(diff);
  const lines = all.filter((l) => l.kind !== 'vault'); // vault bundles are counted by two people: never suspects
  const out: { fp: Fingerprint; lineIds: number[] }[] = [];
  if ((DENOMS as readonly number[]).includes(d)) {
    out.push({ fp: 'note', lineIds: lines.filter((l) => l.amount !== 0).map((l) => l.id) });
  }
  const same = lines.filter((l) => Math.abs(l.amount) === d).map((l) => l.id);
  if (same.length) out.push({ fp: 'line', lineIds: same });
  const dbl = lines.filter((l) => Math.abs(l.amount) * 2 === d).map((l) => l.id);
  if (dbl.length) out.push({ fp: 'double', lineIds: dbl });
  const rate = lines.filter((l) => l.usd && l.rateRight && l.rateUsed && Math.abs(l.usd * (l.rateUsed - l.rateRight)) === d).map((l) => l.id);
  const rateLike = lines.filter((l) => l.usd && d % l.usd === 0 && d / l.usd <= 200).map((l) => l.id);
  const r = rate.length ? rate : rateLike;
  if (r.length) out.push({ fp: 'rate', lineIds: r });
  return out;
}

export const FP_LABEL: Record<Fingerprint, string> = {
  note: 'Одна купюра',
  line: 'Сумма одной строки',
  double: 'Двойная сумма строки',
  rate: 'Разница курсов',
  none: 'Ни один отпечаток не подходит',
};

export const FP_HINT: Record<Fingerprint, string> = {
  note: 'Разница равна одной купюре — лишняя или недоданная купюра в какой-то операции.',
  line: 'Разница равна сумме строки — операция не проведена или проведена дважды.',
  double: 'Разница вдвое больше строки — операция проведена с обратным знаком.',
  rate: 'Разница кратна сумме в долларах — перепутана колонка курса.',
  none: 'Открывай повторы строк по одному.',
};
