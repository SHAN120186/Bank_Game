/**
 * Seeded deterministic random number generator (mulberry32 core, splitmix-style seeding).
 * Gameplay rolls must use the instance from the GameContext, never Math.random().
 */
export class Rng {
  private state = 0;
  private initialSeed = 0;

  constructor(seed: number | string = 1) {
    this.reseed(seed);
  }

  /** Restarts the sequence. A string seed is hashed. */
  reseed(seed: number | string): void {
    const n = typeof seed === 'string' ? Rng.hash(seed) : seed;
    this.initialSeed = n >>> 0;
    this.state = this.initialSeed;
  }

  get seed(): number {
    return this.initialSeed;
  }

  /** Internal state, for snapshots. Restoring it resumes the exact sequence. */
  getState(): number {
    return this.state >>> 0;
  }

  setState(state: number): void {
    this.state = state >>> 0;
  }

  /** Uniform float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform float in [min, max). */
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  /** Uniform integer in [min, max] (inclusive). */
  int(min: number, max: number): number {
    return Math.floor(min + (max - min + 1) * this.next());
  }

  /** True with probability p (0..1). */
  chance(p: number): boolean {
    return this.next() < p;
  }

  /** -1 or 1. */
  sign(): number {
    return this.next() < 0.5 ? -1 : 1;
  }

  /** Random element. Throws on an empty array. */
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('Rng.pick: empty array');
    return items[Math.floor(this.next() * items.length)] as T;
  }

  /** Weighted random index; weights must be non-negative with a positive sum. */
  weightedIndex(weights: readonly number[]): number {
    let total = 0;
    for (const w of weights) total += w;
    if (!(total > 0)) throw new Error('Rng.weightedIndex: weights must sum to a positive number');
    let r = this.next() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i] as number;
      if (r < 0) return i;
    }
    return weights.length - 1;
  }

  /** In-place Fisher-Yates shuffle. Returns the same array. */
  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const a = items[i] as T;
      items[i] = items[j] as T;
      items[j] = a;
    }
    return items;
  }

  /** Independent generator derived from this one (does not disturb callers that share `this`). */
  fork(label = ''): Rng {
    return new Rng((Rng.hash(label) ^ Math.floor(this.next() * 4294967296)) >>> 0);
  }

  /** FNV-1a string hash to an unsigned 32-bit integer. */
  static hash(text: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }
}
