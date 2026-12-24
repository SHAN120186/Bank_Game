import { startLayout } from './build';
import type { Outcome, ShiftSave } from './shift';
import type { FollowUp, PlacedItem } from './types';

export const SAVE_KEY = 'bank-teller-save-v1';
export const SAVE_VERSION = 1;

export interface GameState {
  version: number;
  seed: number;
  day: number;
  stars: number;
  fund: number; // branch fund for building, sum
  xp: number;
  level: number;
  rank: 'intern' | 'cashier';
  layout: PlacedItem[];
  terminalFixed: boolean;
  passwordChanged: boolean | null;
  visorFound: boolean;
  followUps: FollowUp[];
  outcomes: Outcome[];
  rulesSeen: string[];
  examScore: number | null;
  history: DayRecord[];
  muted: boolean;
  calm: boolean;
  /** the day in progress (doors are open), with the morning outcomes already paid */
  shift?: ShiftSave;
  today?: Outcome[];
  /** last day whose results are already counted: a reload in the evening must not replay it */
  closedDay?: number;
  /** times it was continued from the title: a tab left behind must see that the game goes on elsewhere, even before the next client is served */
  opened?: number;
}

export interface DayRecord {
  day: number;
  served: number;
  left: number;
  score: number;
  stars: number;
  earned: number;
  diff: number;
  /** the part of the difference nobody explained; missing in older saves */
  rest?: number;
  found: boolean;
}

export function newGame(seed: number): GameState {
  return {
    version: SAVE_VERSION,
    seed,
    day: 1,
    stars: 2.5,
    fund: 0,
    xp: 0,
    level: 1,
    rank: 'intern',
    layout: startLayout(),
    terminalFixed: false,
    passwordChanged: null,
    visorFound: false,
    followUps: [],
    outcomes: [],
    rulesSeen: [],
    examScore: null,
    history: [],
    muted: false,
    calm: false,
  };
}

interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function storage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function checksum(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
}

/** What this tab has last read or written: anything else in the storage was put there by another tab. */
let known: string | null = null;

export function save(st: GameState, store: StorageLike | null = storage()): boolean {
  if (!store) return false;
  try {
    const body = JSON.stringify(st);
    const raw = JSON.stringify({ v: SAVE_VERSION, c: checksum(body), body });
    store.setItem(SAVE_KEY, raw);
    known = raw;
    return true;
  } catch {
    return false;
  }
}

export function load(store: StorageLike | null = storage()): GameState | null {
  if (!store) return null;
  try {
    const raw = store.getItem(SAVE_KEY);
    known = raw;
    if (!raw) return null;
    const wrap = JSON.parse(raw) as { v: number; c: number; body: string };
    if (wrap.v !== SAVE_VERSION || checksum(wrap.body) !== wrap.c) return null;
    const st = JSON.parse(wrap.body) as GameState;
    return { ...newGame(st.seed), ...st };
  } catch {
    return null;
  }
}

/** A mark stays in place of the save: the other tabs must not play on and write the erased game back. */
export function wipe(store: StorageLike | null = storage()): void {
  try {
    store?.removeItem(SAVE_KEY);
    known = null;
    const mark = `erased ${Date.now()}`;
    store?.setItem(SAVE_KEY, mark);
    known = mark;
  } catch {
    /* ignore */
  }
}

/** Another tab has saved or erased the game since this one last read or wrote it. A save thrown out by the browser itself does not count: this tab plays on. */
export function changedElsewhere(store: StorageLike | null = storage()): boolean {
  try {
    const raw = store?.getItem(SAVE_KEY) ?? null;
    return raw !== null && raw !== known;
  } catch {
    return false;
  }
}
