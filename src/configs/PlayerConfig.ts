/**
 * PlayerConfig - names and base values exactly as in the TZ (section 4, "Параметры персонажа").
 * Plain data, no logic. Runtime code never reads these directly for gameplay numbers that upgrades
 * or gadgets may change: it asks PlayerStats.get(<name>), which applies the modifier pipeline.
 */
export interface PlayerConfig {
  /** Maximum health. */
  maxHealth: number;
  /** Run speed, m/s. */
  moveSpeed: number;
  /** Speed multiplier while sprinting. */
  sprintMultiplier: number;
  /** Dash impulse, m/s. */
  dashSpeed: number;
  /** Dash duration, s. */
  dashDuration: number;
  /** Dash cooldown, s. */
  dashCooldown: number;
  /** Maximum stamina. */
  maxStamina: number;
  /** Stamina regenerated per second. */
  staminaRegenRate: number;
  /** Visor charge capacity. */
  maxVisorEnergy: number;
  /** Visor charge spent per second in AR mode. */
  visorDrainRate: number;
  /** Visor charge regenerated per second outside AR mode. */
  visorRegenRate: number;
  /** Damage bonus while the visor is active (0.25 = +25 %). */
  visorDamageBonus: number;
  /** Base melee damage. */
  baseAttackDamage: number;
  /** Critical hit chance, 0..1. */
  critChance: number;
  /** Critical damage multiplier. */
  critMultiplier: number;
  /** Seconds until the combo counter resets. */
  comboResetTime: number;
  /** Initial AR mode flag. */
  isVisorActive: boolean;
  /** Initial hero level (1-100). */
  currentLevel: number;
}

export const PLAYER_CONFIG: Readonly<PlayerConfig> = Object.freeze({
  maxHealth: 100.0,
  moveSpeed: 6.5,
  sprintMultiplier: 1.45,
  dashSpeed: 18.0,
  dashDuration: 0.22,
  dashCooldown: 1.2,
  maxStamina: 100.0,
  staminaRegenRate: 15.0,
  maxVisorEnergy: 100.0,
  visorDrainRate: 8.5,
  visorRegenRate: 5.0,
  visorDamageBonus: 0.25,
  baseAttackDamage: 15.0,
  critChance: 0.15,
  critMultiplier: 1.75,
  comboResetTime: 3.5,
  isVisorActive: false,
  currentLevel: 1,
});
