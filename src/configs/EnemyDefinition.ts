import type { GameContext } from '../core/GameContext';
import type { RegistryEntry } from '../core/Registry';
import type { EnemyHandle } from '../core/contracts';
import type { CharacterAppearance, JointName } from '../render/CharacterRig';

/**
 * Enemy type definition (TZ: enemy ScriptableObject). One file per type in `src/ai/types/`,
 * default-exporting an EnemyTypeDefinition; the registry discovers it automatically.
 * All numbers are for enemy level 1; health and damage scale with balance.enemyLevelFactor().
 */

/** AI states from the TZ plus the ones the brief adds (recover after an attack, knocked out). */
export type EnemyAIState = 'Patrol' | 'Alert' | 'Chase' | 'Attack' | 'Recover' | 'Stunned' | 'KnockedOut';

export interface EnemyStats {
  maxHealth: number;
  /** Patrol speed and chase speed, m/s. */
  moveSpeed: number;
  chaseSpeed: number;
  /** rad/s */
  turnSpeed: number;
  /** TZ: 12. The hero is noticed inside this radius (and the field of view). */
  detectionRadius: number;
  /** Full field-of-view angle in degrees. */
  fieldOfView: number;
  /** Seconds in Alert (the noticing delay) before the chase starts. */
  alertDelay: number;
  /** TZ: 2.2. */
  attackRange: number;
  /** TZ: 1.5 seconds between attacks. */
  attackCooldown: number;
  /** TZ: 12. */
  attackDamage: number;
  /** Default stun duration when a hit staggers this enemy. */
  stunDuration: number;
  /** 0 = full knock-back, 1 = immovable. */
  knockbackResistance: number;
  /** Collision radius and height, m. */
  radius: number;
  height: number;
  /** Ranged types keep at least this distance. 0 for melee. */
  preferredRange: number;
}

export interface EnemyAttackDefinition {
  id: string;
  kind: 'melee' | 'projectile' | 'area' | 'special';
  /** Multiplier on stats.attackDamage. */
  damageScale: number;
  /** The attack may start when the target is within this range. */
  range: number;
  /** Visible wind-up (the telegraph), active window, and recovery, in seconds. */
  windup: number;
  active: number;
  recover: number;
  /** Seconds before this particular attack can be used again. Default stats.attackCooldown. */
  cooldown?: number;
  /** Melee: hit arc in degrees in front of the enemy. */
  arc?: number;
  /** Knock-back impulse applied to the target, m/s. */
  knockback?: number;
  /** Stun applied to the target, seconds. */
  stun?: number;
  /** Projectile attacks: slow, visible stun/paint shots. */
  projectile?: { speed: number; radius: number; lifetime: number; color: number };
  /** Area attacks: radius in metres. */
  radius?: number;
  /** Character animation id played for the attack (see CharacterRig). Default 'attackLight1'. */
  animation?: string;
  /** Relative weight when the enemy has several usable attacks. Default 1. */
  weight?: number;
}

export interface EnemyGuardDefinition {
  /** Frontal arc in degrees in which hits are blocked. */
  arc: number;
  /** A heavy attack breaks the guard. */
  brokenByHeavy: boolean;
  /** Hits from outside the arc always land. Seconds of stagger when the guard is broken. */
  breakStun: number;
}

export interface EnemyWeakPoint {
  /** Joint the AR weak-point marker is attached to. */
  joint: JointName;
  /** Damage multiplier for hits that reach the weak point (from behind / while staggered). */
  damageMultiplier: number;
}

/** Optional per-type behaviour hooks on top of the standard enemy state machine. */
export interface EnemyBehaviourHooks {
  onSpawn?(enemy: EnemyHandle, ctx: GameContext): void;
  /** Called every simulation step before the state machine. */
  onUpdate?(enemy: EnemyHandle, dt: number, ctx: GameContext): void;
  onStateChanged?(enemy: EnemyHandle, from: string | null, to: string, ctx: GameContext): void;
  onDefeated?(enemy: EnemyHandle, ctx: GameContext): void;
  onDespawn?(enemy: EnemyHandle, ctx: GameContext): void;
}

export interface EnemyTypeDefinition extends RegistryEntry {
  /** 'thug' | 'gunner' | 'brute' | 'tech' | 'chief' | ... */
  readonly id: string;
  /** Loc key of the display name. */
  nameKey: string;
  /** Level on day 1 before wave bonuses. */
  baseLevel: number;
  stats: EnemyStats;
  attacks: EnemyAttackDefinition[];
  appearance: CharacterAppearance;
  /** Base rewards for knocking this enemy out (fed into balance.actionScore). */
  xpReward: number;
  scoreReward: number;
  currencyReward: number;
  /** How many of the shared "attack tokens" an attack of this enemy takes. Default 1. */
  attackTokens?: number;
  guard?: EnemyGuardDefinition;
  weakPoint?: EnemyWeakPoint;
  /** Free-form labels: 'ranged', 'boss', 'jammer', ... */
  tags?: string[];
  hooks?: EnemyBehaviourHooks;
}

/** Baseline stats of the TZ "basic enemy"; spread it and override per type. */
export const BASE_ENEMY_STATS: Readonly<EnemyStats> = Object.freeze({
  maxHealth: 60,
  moveSpeed: 2.2,
  chaseSpeed: 4.6,
  turnSpeed: 8,
  detectionRadius: 12,
  fieldOfView: 140,
  alertDelay: 0.6,
  attackRange: 2.2,
  attackCooldown: 1.5,
  attackDamage: 12,
  stunDuration: 1.2,
  knockbackResistance: 0,
  radius: 0.4,
  height: 1.8,
  preferredRange: 0,
});
