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

  // ---- fights (ours) -----------------------------------------------------------------------------
  /** Seconds of mercy invulnerability after the hero takes a hit. */
  playerMercyInvulnerability: number;
  /** Seconds the hero staggers (cannot move or attack) after taking a hit. */
  playerHurtStagger: number;
  /** How many attack tokens exist: the limit on enemies attacking at the same time. */
  enemyAttackTokens: number;
  /** Enemies without a token keep about this far from the hero and circle. */
  enemyCircleDistance: number;
  /** An enemy that is not looking at the hero still notices him this close. */
  enemyProximitySense: number;
  /** A chasing enemy alerts allies within this radius. */
  enemyAlertShoutRadius: number;
  /** Seconds a knocked-out enemy lies before it is zip-tied, and then before it fades away. */
  enemyDownedTieDelay: number;
  enemyDownedFadeDelay: number;
  enemyDownedFadeTime: number;
  /** Default seconds between enemies of one wave group. */
  waveSpawnInterval: number;
  /** Seconds of calm between a cleared wave and the next one's own startDelay. */
  waveIntermission: number;
  /** Seconds between the hero's knock-out and the GameOver screen. */
  gameOverDelay: number;
  /** Seconds of invulnerability after flow.respawn() stands the hero up. */
  respawnInvulnerability: number;
  /** A reflected projectile flies back this many times faster than it came. */
  projectileReflectSpeed: number;
  /** Seconds before the end of a wind-up at which a melee lunge starts. */
  enemyLungeTime: number;
  /** Fraction of a wind-up during which the enemy still turns with its target. */
  enemyWindupTracking: number;
  /** Seconds between two path searches of one enemy. */
  enemyRepathInterval: number;
  /** Seconds an enemy may take to walk in through its entry door before it is placed inside. */
  enemyEntryTimeout: number;
  /** How often a wave enemy that lost the hero is told where he is now, seconds. */
  enemySearchTipInterval: number;
  /**
   * While more than one enemy is on its feet, each attack cooldown is stretched or shortened by
   * up to this fraction (seeded RNG), so the enemies of a group do not swing in step and two
   * seeds give two different fights. A lone enemy keeps its exact cooldown.
   */
  enemyCooldownJitter: number;
  /** After one enemy starts an attack, no other enemy starts one for this many seconds. */
  enemyAttackStagger: number;
  /** A melee enemy that cannot see its target keeps walking until it is this close (edge to edge). */
  enemyBlindApproachGap: number;
  /** Two enemies never appear at the same door closer together than this, seconds. */
  waveEntrySpacing: number;
  /** Coffee machine: stamina restored, reach in metres, hold time in seconds. */
  coffeeMachineStamina: number;
  coffeeMachineRange: number;
  coffeeMachineHold: number;
  /** Exit lift: reach in metres and hold time in seconds. */
  exitLiftRange: number;
  exitLiftHold: number;

  // ---- karma (ours; the TZ gives only the 1.0..3.0 range) ---------------------------------------
  /** Karma added by one good deed of weight 1. */
  karmaGoodDeed: number;
  /** Karma removed by one bad deed of weight 1. */
  karmaBadDeed: number;
  /** Base score of rescuing a colleague. */
  rescueScore: number;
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

  playerMercyInvulnerability: 0.6,
  playerHurtStagger: 0.22,
  enemyAttackTokens: 2,
  enemyCircleDistance: 3.4,
  enemyProximitySense: 2.5,
  enemyAlertShoutRadius: 9,
  enemyDownedTieDelay: 1.4,
  enemyDownedFadeDelay: 2.2,
  enemyDownedFadeTime: 0.8,
  waveSpawnInterval: 0.8,
  waveIntermission: 2,
  gameOverDelay: 1.5,
  respawnInvulnerability: 2,
  projectileReflectSpeed: 1.25,
  enemyLungeTime: 0.16,
  enemyWindupTracking: 0.7,
  enemyRepathInterval: 0.4,
  enemyEntryTimeout: 8,
  enemySearchTipInterval: 4,
  enemyCooldownJitter: 0.18,
  enemyAttackStagger: 0.35,
  enemyBlindApproachGap: 0.15,
  waveEntrySpacing: 0.45,
  coffeeMachineStamina: 30,
  coffeeMachineRange: 1.9,
  coffeeMachineHold: 0.6,
  exitLiftRange: 2.2,
  exitLiftHold: 0.5,

  karmaGoodDeed: 0.1,
  karmaBadDeed: 0.15,
  rescueScore: 150,
});
