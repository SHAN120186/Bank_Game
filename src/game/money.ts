/** Sum denominations used in the game (stylised notes, all amounts are multiples of 1 000). */
export const DENOMS = [1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000] as const;
export type Denom = (typeof DENOMS)[number];

/** USD notes accepted at exchange in week 1. */
export const USD_DENOMS = [10, 20, 50, 100] as const;
export type UsdDenom = (typeof USD_DENOMS)[number];

/** Banknote colours: similar values (20 000 / 200 000) get clearly different colours. */
export const DENOM_COLOR: Record<Denom, string> = {
  1000: '#8a7f6a',
  2000: '#b0736a',
  5000: '#5f8f6e',
  10000: '#7a6aa8',
  20000: '#c58b3a',
  50000: '#3f7f8f',
  100000: '#4f6db0',
  200000: '#a8506e',
};

/** "1 850 000" with non-breaking spaces: a narrow space made millions look like one long number. */
export function fmt(n: number): string {
  const neg = n < 0;
  const s = Math.abs(Math.round(n)).toString();
  const out: string[] = [];
  for (let i = s.length; i > 0; i -= 3) out.unshift(s.slice(Math.max(0, i - 3), i));
  return (neg ? '−' : '') + out.join('\u00a0');
}

export function fmtSum(n: number): string {
  return `${fmt(n)}\u00a0сум`; // never on two lines
}

/** Short label for a note: "200 000", "5 000". */
export function denomLabel(d: number): string {
  return fmt(d);
}

/** Round to 1 000 in the client's favour: when the bank pays, round up. */
export function roundPayout(n: number): number {
  return Math.ceil(n / 1000) * 1000;
}

export type Notes = Partial<Record<number, number>>;

export function notesTotal(notes: Notes): number {
  let t = 0;
  for (const [d, c] of Object.entries(notes)) t += Number(d) * (c ?? 0);
  return t;
}

export function countNotes(notes: Notes): number {
  return Object.values(notes).reduce<number>((a, c) => a + (c ?? 0), 0);
}

export function addNotes(a: Notes, b: Notes, sign = 1): Notes {
  const out: Notes = { ...a };
  for (const [k, c] of Object.entries(b)) {
    const d = Number(k);
    out[d] = (out[d] ?? 0) + sign * (c ?? 0);
  }
  return out;
}

/** Greedy split of an amount into the given denominations, limited by stock when given. */
export function splitAmount(amount: number, denoms: readonly number[], stock?: Notes): Notes | null {
  const out: Notes = {};
  let rest = amount;
  const sorted = [...denoms].sort((a, b) => b - a);
  for (const d of sorted) {
    const avail = stock ? (stock[d] ?? 0) : Infinity;
    const n = Math.min(Math.floor(rest / d), avail);
    if (n > 0) {
      out[d] = n;
      rest -= n * d;
    }
  }
  return rest === 0 ? out : null;
}
