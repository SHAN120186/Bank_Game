import type { EventBus } from './EventBus';
import type { ISaveSystem, LeaderboardEntry } from './SaveSystem';
import type { Disposer } from './types';

/** How many entries the local leaderboard keeps. */
export const LEADERBOARD_SIZE = 10;
/** Longest stored player name (characters). */
export const LEADERBOARD_NAME_MAX = 16;

/** The result of a run that ended, before it has a name. */
export interface LeaderboardCandidate {
  score: number;
  level: number;
  day: number;
  outcome: 'defeated' | 'victory' | 'quit';
}

/**
 * The local top-10 (BRIEF: no backend). `ctx.services.leaderboard`.
 *
 * Who does what: the flow director publishes `runEnded` when a run is over; this service turns
 * it into `pending` when the score would enter the table; the leaderboard screen asks for a name
 * and calls submitPending(name) (or dismissPending()). Nothing is written without a name.
 */
export interface ILeaderboard {
  /** Best first, at most `capacity` entries. Treat as read-only. */
  readonly entries: readonly LeaderboardEntry[];
  readonly capacity: number;
  /** A finished run whose score qualifies and still waits for a name; null otherwise. */
  readonly pending: LeaderboardCandidate | null;
  /**
   * The name to put into the name field: the one the player used last time, else the platform's
   * display name (ctx.services.platform.displayName), else ''. Already cleaned for the table.
   */
  readonly suggestedName: string;
  /** True when `score` would enter the table now. A score of 0 never qualifies. */
  qualifies(score: number): boolean;
  /** Adds an entry and saves. Returns its 1-based rank, or -1 when it did not make the table. */
  submit(entry: { name: string; score: number; level: number; day: number; date?: string }): number;
  /** submit() for the pending result. Returns the rank, or -1 when nothing is pending. */
  submitPending(name: string): number;
  dismissPending(): void;
  /** Empties the table and saves. */
  clear(): void;
}

/** Trims a name to what the table stores (no control characters, at most LEADERBOARD_NAME_MAX). */
export function cleanLeaderboardName(name: string): string {
  let out = '';
  for (const ch of name) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) continue;
    out += ch;
  }
  out = out.replace(/\s+/g, ' ').trim();
  return Array.from(out).slice(0, LEADERBOARD_NAME_MAX).join('');
}

/** What the default leaderboard keeps in its save module ('leaderboard'). */
interface LeaderboardModuleData {
  lastName?: string;
}

/** The default implementation, over `save.data.leaderboard`. */
export class SaveLeaderboard implements ILeaderboard {
  readonly capacity = LEADERBOARD_SIZE;
  private _pending: LeaderboardCandidate | null = null;
  private readonly off: Disposer;

  /**
   * @param platformName Asked whenever a name is suggested and the player has not typed one yet.
   */
  constructor(
    private readonly save: ISaveSystem,
    private readonly events: EventBus,
    private readonly platformName: () => string | null = () => null,
  ) {
    this.off = events.on('runEnded', ({ outcome, score, day, level }) => {
      this._pending = this.qualifies(score) ? { outcome, score, day, level } : null;
    });
  }

  get entries(): readonly LeaderboardEntry[] {
    return this.save.data.leaderboard;
  }

  get pending(): LeaderboardCandidate | null {
    return this._pending;
  }

  get suggestedName(): string {
    const last = (this.save.data.modules.leaderboard as LeaderboardModuleData | undefined)?.lastName;
    if (typeof last === 'string' && last.length > 0) return cleanLeaderboardName(last);
    let name: string | null = null;
    try {
      name = this.platformName();
    } catch {
      name = null;
    }
    return typeof name === 'string' ? cleanLeaderboardName(name) : '';
  }

  qualifies(score: number): boolean {
    if (!(score > 0)) return false;
    const list = this.save.data.leaderboard;
    if (list.length < this.capacity) return true;
    const last = list[list.length - 1];
    return !last || score > last.score;
  }

  submit(entry: { name: string; score: number; level: number; day: number; date?: string }): number {
    if (!this.qualifies(entry.score)) return -1;
    const list = this.save.data.leaderboard;
    const stored: LeaderboardEntry = {
      name: cleanLeaderboardName(entry.name) || '---',
      score: Math.floor(entry.score),
      level: Math.max(1, Math.floor(entry.level)),
      day: Math.max(1, Math.floor(entry.day)),
      date: entry.date ?? new Date().toISOString(),
    };
    // After every entry with the same or a higher score: an earlier result keeps its place.
    let index = list.length;
    for (let i = 0; i < list.length; i++) {
      if (stored.score > (list[i] as LeaderboardEntry).score) {
        index = i;
        break;
      }
    }
    list.splice(index, 0, stored);
    if (list.length > this.capacity) list.length = this.capacity;
    if (stored.name !== '---') this.save.getModule<LeaderboardModuleData>('leaderboard', {}).lastName = stored.name;
    this.save.commit();
    this.events.emit('leaderboardChanged', { rank: index + 1, entry: stored });
    return index + 1;
  }

  submitPending(name: string): number {
    const p = this._pending;
    if (!p) return -1;
    this._pending = null;
    return this.submit({ name, score: p.score, level: p.level, day: p.day });
  }

  dismissPending(): void {
    this._pending = null;
  }

  clear(): void {
    this.save.data.leaderboard.length = 0;
    this._pending = null;
    this.save.commit();
    this.events.emit('leaderboardChanged', { rank: -1, entry: null });
  }

  dispose(): void {
    this.off();
  }
}
