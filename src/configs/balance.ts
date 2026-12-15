import { GAME_BALANCE, type GameBalanceConfig } from './GameBalanceConfig';

/**
 * Balance formulas as pure functions (TZ section 4, "Формулы баланса").
 * Every function takes the balance config as an optional last argument so tests and
 * designers can try other coefficients; the default is GAME_BALANCE.
 */

export interface DamageInput {
  /** BaseDamage. */
  baseDamage: number;
  /** Hero level, 1..100. */
  level: number;
  isCrit: boolean;
  /** critMultiplier from PlayerConfig / PlayerStats. */
  critMultiplier: number;
  isVisorActive: boolean;
  /** visorDamageBonus from PlayerConfig / PlayerStats (0.25). */
  visorDamageBonus: number;
}

/**
 * Damage_final = BaseDamage x (1 + 0.08 x (Level - 1)) x CritMult x (1 + VisorBonus)
 * CritMult = critMultiplier on a crit, else 1; VisorBonus = visorDamageBonus with the visor on, else 0.
 */
export function finalDamage(input: DamageInput, balance: GameBalanceConfig = GAME_BALANCE): number {
  const levelFactor = 1 + balance.damagePerLevel * (input.level - 1);
  const critMult = input.isCrit ? input.critMultiplier : 1;
  const visorBonus = input.isVisorActive ? input.visorDamageBonus : 0;
  return input.baseDamage * levelFactor * critMult * (1 + visorBonus);
}

/** XP_required(L) = floor(100 x L^1.45): the XP needed to advance from level L to level L + 1. */
export function xpRequiredForLevel(level: number, balance: GameBalanceConfig = GAME_BALANCE): number {
  if (level < 1) return 0;
  return Math.floor(balance.xpBase * Math.pow(level, balance.xpExponent));
}

/** Total XP that has to be earned to reach `level` starting from level 1 with 0 XP. */
export function totalXpForLevel(level: number, balance: GameBalanceConfig = GAME_BALANCE): number {
  const target = Math.min(Math.max(1, Math.floor(level)), balance.maxLevel);
  let total = 0;
  for (let l = 1; l < target; l++) total += xpRequiredForLevel(l, balance);
  return total;
}

export interface LevelProgress {
  /** Level reached with the given total XP (1..maxLevel). */
  level: number;
  /** XP already earned inside the current level. */
  xpIntoLevel: number;
  /** XP needed to finish the current level (0 at max level). */
  xpForNextLevel: number;
  /** xpIntoLevel / xpForNextLevel, 1 at max level. */
  progress: number;
}

/** Level-from-total-XP: the inverse of the XP curve, capped at maxLevel. */
export function levelFromTotalXp(totalXp: number, balance: GameBalanceConfig = GAME_BALANCE): LevelProgress {
  let remaining = Math.max(0, totalXp);
  let level = 1;
  while (level < balance.maxLevel) {
    const need = xpRequiredForLevel(level, balance);
    if (remaining < need) {
      return { level, xpIntoLevel: remaining, xpForNextLevel: need, progress: need > 0 ? remaining / need : 0 };
    }
    remaining -= need;
    level++;
  }
  return { level: balance.maxLevel, xpIntoLevel: 0, xpForNextLevel: 0, progress: 1 };
}

/** Score = BaseActionScore x (1 + 0.1 x ComboCount) x KarmaMultiplier (karma is clamped to 1..3). */
export function actionScore(
  baseActionScore: number,
  comboCount: number,
  karmaMultiplier: number,
  balance: GameBalanceConfig = GAME_BALANCE,
): number {
  const karma = clampKarma(karmaMultiplier, balance);
  return baseActionScore * (1 + balance.comboScoreFactor * Math.max(0, comboCount)) * karma;
}

export function clampKarma(karmaMultiplier: number, balance: GameBalanceConfig = GAME_BALANCE): number {
  return Math.min(balance.karmaMax, Math.max(balance.karmaMin, karmaMultiplier));
}

export interface DayScaling {
  /** 1-based day number this scaling describes. */
  day: number;
  /** Added to every enemy's base level. */
  enemyLevelBonus: number;
  /** Multiplies enemy max health. */
  enemyHealthMultiplier: number;
  /** Multiplies enemy damage. */
  enemyDamageMultiplier: number;
  /** Multiplies the enemy count of each wave group (round up). */
  waveSizeMultiplier: number;
  /** Multiplies XP, score and currency rewards. */
  rewardMultiplier: number;
}

/**
 * Day loop scaling: day 1 is the base game, each later day replays the four floors with
 * stronger and larger waves and richer rewards (linear steps, wave size capped).
 */
export function dayScaling(day: number, balance: GameBalanceConfig = GAME_BALANCE): DayScaling {
  const d = Math.max(1, Math.floor(day));
  const extra = d - 1;
  return {
    day: d,
    enemyLevelBonus: extra * balance.dayEnemyLevelStep,
    enemyHealthMultiplier: 1 + extra * balance.dayHealthStep,
    enemyDamageMultiplier: 1 + extra * balance.dayDamageStep,
    waveSizeMultiplier: Math.min(balance.dayWaveSizeCap, 1 + extra * balance.dayWaveSizeStep),
    rewardMultiplier: 1 + extra * balance.dayRewardStep,
  };
}

/** Number of enemies in a wave group after day scaling (never below the base count). */
export function scaledWaveCount(baseCount: number, day: number, balance: GameBalanceConfig = GAME_BALANCE): number {
  return Math.max(baseCount, Math.ceil(baseCount * dayScaling(day, balance).waveSizeMultiplier));
}

/** Enemy stat growth with enemy level, mirroring the hero's damage growth: 1 + 0.08 x (level - 1). */
export function enemyLevelFactor(level: number, balance: GameBalanceConfig = GAME_BALANCE): number {
  return 1 + balance.enemyStatPerLevel * (Math.max(1, level) - 1);
}
