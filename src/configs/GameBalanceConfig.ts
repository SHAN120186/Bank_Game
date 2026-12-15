/**
 * GameBalanceConfig - the remaining tunable constants: the extra numbers from the TZ reference code,
 * the formula coefficients, and the values that our own design decisions needed (movement feel,
 * day scaling). Plain data; the formulas that use it are in `balance.ts`.
 */
export interface GameBalanceConfig {
  // ---- TZ reference-code constants --------------------------------------------------------
  /** Sprint is available only while stamina is above this. */
  sprintMinStamina: number;
  /**
   * Ours: after sprinting until exhaustion (stamina fell to sprintMinStamina with the key still
   * held) the sprint re-engages by itself only above this, so the speed does not flicker at the limit.
   * Releasing and pressing the key again restarts the sprint as soon as stamina > sprintMinStamina.
   */
  sprintResumeStamina: number;
  /** Stamina spent per second while sprinting. */
  sprintStaminaDrain: number;
  /** Stamina cost of one dash; a dash needs at least this much. */
  dashStaminaCost: number;
  /** The visor can be switched on only with at least this much charge; at 0 it switches off. */
  visorMinEnergyToActivate: number;
  /** Base enemy numbers (the "basic enemy" of the TZ). */
  enemyDetectionRadius: number;
  enemyAttackRange: number;
  enemyAttackCooldown: number;
  enemyAttackDamage: number;
  /** An enemy loses its target beyond detectionRadius * this. */
  enemyLoseTargetFactor: number;
  /** An enemy leaves Attack when the target is beyond attackRange * this. */
  enemyAttackExitFactor: number;

  // ---- formula coefficients (TZ section 4) -------------------------------------------------
  /** Damage growth per hero level: Base * (1 + this * (Level - 1)). */
  damagePerLevel: number;
  /** XP_required(L) = floor(xpBase * L ^ xpExponent). */
  xpBase: number;
  xpExponent: number;
  /** Score = Base * (1 + this * ComboCount) * KarmaMultiplier. */
  comboScoreFactor: number;
  maxLevel: number;
  karmaMin: number;
  karmaMax: number;

  // ---- movement feel (ours; the TZ gives only speeds) ---------------------------------------
  /** Ground acceleration towards the wanted velocity, m/s^2. */
  moveAcceleration: number;
  /** Deceleration when there is no move input, m/s^2. */
  moveDeceleration: number;
  /** Turn rate of the hero's body towards the move direction, rad/s. */
  turnSpeed: number;
  /** Seconds of invulnerability from the start of a dash. */
  dashInvulnerability: number;
  /** Fraction of dash speed kept as run momentum when the dash ends (0..1). */
  dashExitSpeedFactor: number;
  /** Seconds after sprinting/dashing before stamina starts to regenerate (0 = at once). */
  staminaRegenDelay: number;
  /** Hero collision radius and height, m. */
  playerRadius: number;
  playerHeight: number;

  // ---- day loop scaling (ours; see BRIEF "Days loop") ---------------------------------------
  /** Enemy levels added per day after the first. */
  dayEnemyLevelStep: number;
  /** Enemy health multiplier added per day after the first. */
  dayHealthStep: number;
  /** Enemy damage multiplier added per day after the first. */
  dayDamageStep: number;
  /** Wave size multiplier added per day after the first, and its cap. */
  dayWaveSizeStep: number;
  dayWaveSizeCap: number;
  /** XP/score reward multiplier added per day after the first. */
  dayRewardStep: number;
  /** Enemy stat growth per enemy level (health and damage): 1 + this * (level - 1). */
  enemyStatPerLevel: number;
}

export const GAME_BALANCE: Readonly<GameBalanceConfig> = Object.freeze({
  sprintMinStamina: 5,
  sprintResumeStamina: 20,
  sprintStaminaDrain: 20,
  dashStaminaCost: 25,
  visorMinEnergyToActivate: 10,
  enemyDetectionRadius: 12,
  enemyAttackRange: 2.2,
  enemyAttackCooldown: 1.5,
  enemyAttackDamage: 12,
  enemyLoseTargetFactor: 1.5,
  enemyAttackExitFactor: 1.2,

  damagePerLevel: 0.08,
  xpBase: 100,
  xpExponent: 1.45,
  comboScoreFactor: 0.1,
  maxLevel: 100,
  karmaMin: 1.0,
  karmaMax: 3.0,

  moveAcceleration: 60,
  moveDeceleration: 48,
  turnSpeed: 14,
  dashInvulnerability: 0.2,
  dashExitSpeedFactor: 0.4,
  staminaRegenDelay: 0,
  playerRadius: 0.38,
  playerHeight: 1.8,

  dayEnemyLevelStep: 8,
  dayHealthStep: 0.35,
  dayDamageStep: 0.2,
  dayWaveSizeStep: 0.25,
  dayWaveSizeCap: 2.5,
  dayRewardStep: 0.5,
  enemyStatPerLevel: 0.08,
});
