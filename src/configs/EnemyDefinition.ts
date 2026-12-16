import type * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { RegistryEntry } from '../core/Registry';
import type { Combatant, EnemyHandle } from '../core/contracts';
import type { DamageInfo, DamageKind } from '../core/Damage';
import type { CharacterAppearance, JointName } from '../render/CharacterRig';
import type { WaveGroup } from './WaveDefinition';

/**
 * Enemy type definition (TZ: enemy ScriptableObject). One file per type in `src/ai/types/`,
 * default-exporting an EnemyTypeDefinition; the registry discovers it automatically.
 * All numbers are for enemy level 1; health and damage scale with balance.enemyLevelFactor()
 * and the day (balance.dayScaling()).
 *
 * A type is data first (stats, attacks, look, guard, weak point, phases, aura) and hooks second.
 * The standard state machine reads the data; hooks change or replace single decisions.
 */

/**
 * The standard AI states: the five from the TZ plus Downed (knocked out - the non-lethal end
 * state). A type may add its own states with `hooks.states`, so `aiState` is a string.
 */
export type EnemyAIState = 'Patrol' | 'Alert' | 'Chase' | 'Attack' | 'Stunned' | 'Downed';
export const ENEMY_AI_STATES: readonly EnemyAIState[] = ['Patrol', 'Alert', 'Chase', 'Attack', 'Stunned', 'Downed'];

/** Where an attack in progress is. 'none' = not attacking (in the Attack state: waiting for the cooldown). */
export type EnemyAttackPhase = 'none' | 'windup' | 'active' | 'recovery';

export interface EnemyStats {
  maxHealth: number;
  /** Patrol speed and chase speed, m/s. */
  moveSpeed: number;
  chaseSpeed: number;
  /** rad/s */
  turnSpeed: number;
  /** TZ: 12. The hero is noticed inside this radius (and the field of view, with a clear line of sight). */
  detectionRadius: number;
  /** Full field-of-view angle in degrees. */
  fieldOfView: number;
  /** Seconds in Alert (the noticing delay) before the chase starts. */
  alertDelay: number;
  /** TZ: 2.2. The Attack state is entered at this distance and left beyond 1.2x it. */
  attackRange: number;
  /** TZ: 1.5 seconds from the start of one attack to the start of the next. */
  attackCooldown: number;
  /** TZ: 12. */
  attackDamage: number;
  /** Seconds a hit without its own stun value staggers this enemy (0 = never flinches). */
  flinchDuration: number;
  /** Default stun duration for stun(seconds) callers that pass nothing and for a broken guard. */
  stunDuration: number;
  /** 0 = full knock-back, 1 = immovable. */
  knockbackResistance: number;
  /** Collision radius and height, m. */
  radius: number;
  height: number;
  /** Ranged types keep about this distance to the target and back off when it comes closer. 0 for melee. */
  preferredRange: number;
}

export interface EnemyProjectileDefinition {
  /** m/s - slow enough to see coming. */
  speed: number;
  radius: number;
  /** Seconds before it fizzles out. */
  lifetime: number;
  color: number;
  /** Damage kind of the hit. Default 'projectile'. */
  kind?: DamageKind;
  /** Default true: a swing of the hero's briefcase or a reflecting shield sends it back. */
  reflectable?: boolean;
  /** Muzzle height above the floor, m. Default 1.25. */
  height?: number;
}

export interface EnemyAttackDefinition {
  id: string;
  /**
   * 'melee': arc sweep in front. 'projectile': fires `projectile` at the start of the active
   * window. 'area': everything within `radius`. 'special': only hooks.performAttack acts.
   */
  kind: 'melee' | 'projectile' | 'area' | 'special';
  /** Multiplier on stats.attackDamage. */
  damageScale: number;
  /** The attack may start when the target is within this range (centre to centre). */
  range: number;
  /** Do not use the attack closer than this (ranged types). Default 0. */
  minRange?: number;
  /** Visible wind-up (the telegraph), active window, and recovery, in seconds. */
  windup: number;
  active: number;
  recover: number;
  /** Seconds before this particular attack can be used again. Default stats.attackCooldown. */
  cooldown?: number;
  /** Melee: hit arc in degrees in front of the enemy. Default 100. */
  arc?: number;
  /**
   * Melee: how far the swing reaches, from the enemy's centre to the edge of the target's capsule,
   * measured when the active window begins (after the lunge). Default: `range`.
   */
  reach?: number;
  /** Melee: metres the enemy steps into the swing at the end of the wind-up. Default 0. */
  lunge?: number;
  /** Knock-back impulse applied to the target, m/s. */
  knockback?: number;
  /** Stun applied to the target, seconds. */
  stun?: number;
  /** Projectile attacks: slow, visible, reflectable shots. */
  projectile?: EnemyProjectileDefinition;
  /** Projectile attacks: shots per attack (spread evenly over the active window). Default 1. */
  burst?: number;
  /** Area attacks: radius in metres. */
  radius?: number;
  /** The attack needs a clear line of sight to start. Default: true for 'projectile', false otherwise. */
  needsLineOfSight?: boolean;
  /** True: light hits do not interrupt the wind-up (heavy hits, stuns and guard breaks still do). */
  superArmor?: boolean;
  /** Attack tokens this attack takes while it runs. Default: the type's attackTokens. */
  tokens?: number;
  /** Character animation id played for the attack (see CharacterRig). Default 'attackHeavy'. */
  animation?: string;
  /** Relative weight when the enemy has several usable attacks. Default 1. */
  weight?: number;
}

export interface EnemyGuardDefinition {
  /** Frontal arc in degrees in which hits are blocked while the guard is up. */
  arc: number;
  /** A hit with guardBreak (the hero's heavy attack) breaks the guard. */
  brokenByHeavy: boolean;
  /** Seconds of stun when the guard is broken (the weak point is open meanwhile). */
  breakStun: number;
  /** Fraction of a blocked hit that still gets through (0 = none). Default 0. */
  chip?: number;
  /** Seconds after a break before the guard can be raised again. Default 2. */
  recoverTime?: number;
}

export interface EnemyWeakPoint {
  /** Joint the AR weak-point marker is attached to. */
  joint: JointName;
  /** Damage multiplier for hits that reach the weak point. */
  damageMultiplier: number;
  /**
   * Hits from behind reach it: the attacker must be outside this frontal arc (degrees).
   * Default 200. Hits on a stunned enemy always reach it.
   */
  frontArc?: number;
}

/**
 * A health threshold that changes how the enemy fights (multi-phase bosses). The hit that starts
 * a phase does not stagger the enemy and cancels its attack in progress; `onPhaseChanged` may
 * put it into a state of its own (see `hooks.states`).
 */
export interface EnemyPhaseDefinition {
  id: string;
  /** The phase begins when health / maxHealth drops to or below this (the first phase uses 1). */
  healthBelow: number;
  /** Stat overrides while this phase (or a later one without its own value) is active. maxHealth is fixed at spawn. */
  stats?: Partial<EnemyStats>;
  /** Ids of the attacks usable in this phase. Default: all. */
  attacks?: readonly string[];
  /** Seconds of invulnerability when the phase begins (a roar, a costume change). */
  invulnerable?: number;
  /** Wave groups requested from the wave manager when the phase begins. */
  reinforcements?: readonly WaveGroup[];
}

/** A periodic effect on nearby allies (support types): buffs, heals, shields. */
export interface EnemyAuraDefinition {
  radius: number;
  /** Seconds between pulses. */
  interval: number;
  /** Called once per pulse with the fighting allies in range (never the emitter itself). */
  apply(enemy: EnemyHandle, allies: readonly EnemyHandle[], ctx: GameContext): void;
}

/** What the movement hook asks for this step. */
export interface EnemyMoveIntent {
  /** Point to move to. */
  x: number;
  z: number;
  /** m/s. 0 = stand still. */
  speed: number;
  /** Point to look at while moving; omit to face the move direction. */
  faceX?: number;
  faceZ?: number;
  /** True: go straight (strafing, backing off). False: follow a navigation path. */
  direct: boolean;
}

/** An extra AI state supplied by a type (boss intermission, flee, deploy...). */
export interface EnemyStateDefinition {
  enter?(enemy: EnemyHandle, from: string | null, ctx: GameContext): void;
  /** Every simulation step. Leave with enemy.setState(...). */
  update?(enemy: EnemyHandle, dt: number, ctx: GameContext): void;
  exit?(enemy: EnemyHandle, to: string, ctx: GameContext): void;
}

/**
 * Per-type behaviour hooks on top of the standard state machine. Every hook is optional; a hook
 * that returns `undefined` leaves the standard behaviour in place.
 *
 *   ranged     stats.preferredRange + an attack of kind 'projectile' (no hook needed);
 *              `steer` for cover-seeking, `chooseAttack` for burst logic
 *   guarded    `guard` + `weakPoint` on the definition (no hook needed); `interceptDamage` for
 *              anything unusual (reflecting shield, armour plates)
 *   support    `aura` on the definition; `onUpdate` + ctx.services.enemies.spawn(...) for deployables
 *   boss       `phases` on the definition; `onPhaseChanged`, `states`, `performAttack`
 */
export interface EnemyBehaviourHooks {
  onSpawn?(enemy: EnemyHandle, ctx: GameContext): void;
  /** Every simulation step before the state machine (not while knocked out or frozen by hit-stop). */
  onUpdate?(enemy: EnemyHandle, dt: number, ctx: GameContext): void;
  onStateChanged?(enemy: EnemyHandle, from: string | null, to: string, ctx: GameContext): void;
  /** Perception: return true/false to decide whether the enemy notices `target` this step. */
  canNotice?(enemy: EnemyHandle, target: Combatant, ctx: GameContext): boolean | undefined;
  /**
   * Movement while chasing or waiting for an attack: fill `out` and return true to take over
   * (keep distance, circle, flee, take cover).
   */
  steer?(enemy: EnemyHandle, target: Combatant, out: EnemyMoveIntent, ctx: GameContext): boolean;
  /**
   * Picks the next attack from the usable ones (in range, off cooldown, allowed by the phase).
   * Return null to hold the attack back this step.
   */
  chooseAttack?(enemy: EnemyHandle, usable: readonly EnemyAttackDefinition[], ctx: GameContext): EnemyAttackDefinition | null | undefined;
  /** An attack entered a phase; 'none' = it ended or was interrupted (`interrupted` tells which). */
  onAttackPhase?(enemy: EnemyHandle, attack: EnemyAttackDefinition, phase: EnemyAttackPhase, interrupted: boolean, ctx: GameContext): void;
  /**
   * Called every step of the active window. Return true when the hook dealt with the hit itself
   * (required for attacks of kind 'special'); the standard hit test is skipped then.
   */
  performAttack?(enemy: EnemyHandle, attack: EnemyAttackDefinition, dt: number, ctx: GameContext): boolean | undefined;
  /**
   * Inside the damage pipeline, for every hit aimed at this enemy, before the standard guard
   * (priority 70): reduce, absorb, reflect or cancel via `info`.
   */
  interceptDamage?(enemy: EnemyHandle, info: DamageInfo, ctx: GameContext): void;
  /** After a hit removed health. */
  onDamaged?(enemy: EnemyHandle, info: DamageInfo, ctx: GameContext): void;
  /** The guard blocked a hit / was broken. */
  onGuard?(enemy: EnemyHandle, info: DamageInfo, broken: boolean, ctx: GameContext): void;
  /** Health crossed a phase threshold. */
  onPhaseChanged?(enemy: EnemyHandle, phase: EnemyPhaseDefinition, index: number, ctx: GameContext): void;
  /** Knocked out. `info` is null when it was not caused by a hit (debug, scripts). */
  onDefeated?(enemy: EnemyHandle, info: DamageInfo | null, ctx: GameContext): void;
  onDespawn?(enemy: EnemyHandle, ctx: GameContext): void;
  /** Extra AI states by id; enter them with enemy.setState(id). */
  states?: Readonly<Record<string, EnemyStateDefinition>>;
}

/** The custom model of a non-humanoid enemy (see EnemyTypeDefinition.createBody). */
export interface EnemyBody {
  readonly root: THREE.Object3D;
  /** Once per rendered frame (0 while paused or in hit-stop). */
  update?(visualDt: number): void;
  /** 0..1, the fade of a knocked-out enemy. */
  setOpacity?(opacity: number): void;
  /** Frees geometry and materials the body owns. */
  dispose(): void;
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
  /** The look: a rig outfit for ctx.characters.create(). */
  appearance: CharacterAppearance;
  /**
   * For an enemy that is not a humanoid (a drone, a turret): builds its own model. The rig from
   * `appearance` is still created - hidden - and keeps providing the joints, the animation state,
   * the cues and the blob shadow; `root` is added under the rig's root (feet at the origin, +Z
   * forward). Called once when the enemy spawns.
   */
  createBody?(ctx: GameContext, enemy: EnemyHandle): EnemyBody;
  /** Base rewards for knocking this enemy out (fed into balance.actionScore). */
  xpReward: number;
  scoreReward: number;
  currencyReward: number;
  /** How many of the shared "attack tokens" an attack of this enemy takes. Default 1; 0 = never waits. */
  attackTokens?: number;
  guard?: EnemyGuardDefinition;
  weakPoint?: EnemyWeakPoint;
  /** Ordered from the first phase (healthBelow 1) to the last. */
  phases?: EnemyPhaseDefinition[];
  aura?: EnemyAuraDefinition;
  /** Seconds the knocked-out body lies before it is zip-tied, and then before it fades. */
  downedTieDelay?: number;
  downedFadeDelay?: number;
  /** Free-form labels: 'ranged', 'boss', 'jammer', 'deployable', ... */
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
  flinchDuration: 0.28,
  stunDuration: 1.2,
  knockbackResistance: 0,
  radius: 0.4,
  height: 1.8,
  preferredRange: 0,
});
