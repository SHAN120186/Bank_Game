import { NORM, REWARD } from './calendar';
import type { OpKind } from './types';

export interface ServeResult {
  clientId: string;
  ticket: string;
  op: OpKind;
  stars: number; // 1..5
  income: number;
  xp: number;
  reasons: string[];
  clean: boolean; // no visor used and no correction noticed by client
  left?: boolean;
  refused?: boolean;
  /** greeted in the client's own language */
  inLang?: boolean;
}

export interface RateInput {
  op: OpKind;
  seconds: number; // time at the window
  clientNoticedError: boolean;
  /** hurt by a rude answer or a false alarm */
  offended: boolean;
  wentRed: boolean;
  answeredInLang: boolean;
  normActive: boolean;
  strict: boolean;
}

/** Client rating 1..5 (section 3 of the scenario). */
export function rateClient(i: RateInput): { stars: number; reasons: string[] } {
  let s = 3;
  const reasons: string[] = [];
  // the chips tell what the client felt: a mistake nobody has noticed yet must not be praised or betrayed
  const unhappy = i.clientNoticedError || i.offended;
  if (!unhappy) {
    s += 1;
    reasons.push('+1 клиент доволен');
  }
  if (i.normActive && i.seconds <= NORM[i.op]) {
    s += 1;
    reasons.push('+1 быстро');
  }
  if (i.answeredInLang) {
    s += 1;
    reasons.push('+1 на языке клиента');
  }
  if (unhappy) {
    s -= 1;
    reasons.push(i.clientNoticedError ? '−1 клиент заметил ошибку' : '−1 клиент обижен');
  }
  if (i.wentRed && i.strict) {
    s -= 1;
    reasons.push('−1 долгое ожидание');
  }
  return { stars: Math.max(1, Math.min(5, s)), reasons };
}

export function reward(op: OpKind, stars: number, big = false): { income: number; xp: number } {
  const k = 0.6 + 0.1 * stars;
  const r = REWARD[op];
  const mult = big ? 2 : 1;
  return { income: Math.round((r.income * k * mult) / 1000) * 1000, xp: Math.round(r.xp * k) };
}

/** Day score = mean client stars + modifiers (clamped to ±1). */
export function dayScore(clientStars: number[], modifiers: number[]): number {
  if (!clientStars.length) return 3;
  const mean = clientStars.reduce((a, b) => a + b, 0) / clientStars.length;
  const mod = Math.max(-1, Math.min(1, modifiers.reduce((a, b) => a + b, 0)));
  return Math.max(1, Math.min(5, mean + mod));
}

/** Stars move a quarter of the way toward the day score. */
export function nextStars(stars: number, score: number): number {
  return Math.max(1, Math.min(5, stars + (score - stars) / 4));
}

export function halfStars(s: number): number {
  return Math.round(s * 2) / 2;
}

/** XP needed to reach the next level. */
export function xpForLevel(level: number): number {
  return 150 + (level - 1) * 60;
}
