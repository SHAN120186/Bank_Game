import type * as THREE from 'three';
import type { Damageable } from './Damage';
import type { CircleBody } from '../level/CollisionWorld';
import type { Vec2 } from './types';

/**
 * Contracts for gameplay parts that are implemented after the foundation (combat, visor, enemies,
 * waves). The foundation ships harmless defaults so everything runs before the real code exists;
 * the real implementations replace them:
 *
 *   ctx.player.combat = new PlayerCombat(ctx);          // src/player/PlayerCombat.ts
 *   ctx.player.visor = new VisorSystem(ctx);            // src/player/VisorSystem.ts
 *   ctx.services.provide('enemies', new EnemyManager(ctx));
 *   ctx.services.provide('waves', new WaveManager(ctx));
 */

/** A character that takes part in fights (hero, enemies, colleagues). */
export interface Combatant extends Damageable {
  /** 'player', an enemy type id, or 'colleague'. */
  readonly kind: string;
  /** Yaw in radians (see yawToDir in types.ts). */
  readonly facing: number;
  /** Collision radius and height in metres. */
  readonly radius: number;
  readonly height: number;
  /** Scene object whose position is the character's feet. */
  readonly object3d: THREE.Object3D;
  /** Collision body, null when the character is not in the collision world. */
  readonly body: CircleBody | null;
}

// ---- visor ---------------------------------------------------------------------------------

export type VisorToggleReason = 'player' | 'energyEmpty' | 'jammed' | 'script' | 'stateChange';

/**
 * AR visor logic (TZ VisorSystem): toggling, energy drain/regeneration, jamming.
 * Rules: can be switched on only with visorEnergy >= visorMinEnergyToActivate (10); drains
 * visorDrainRate per second while on; switches itself off at 0; regenerates visorRegenRate per
 * second while off. Publishes `visorToggled`. Must keep PlayerStats.isVisorActive in sync and
 * drive ctx.services.visorFx / arMarkers / audio.setVisorFilter.
 */
export interface IVisorSystem {
  /** True once the hero owns the visor (picked up in the routine intro). */
  readonly hasVisor: boolean;
  readonly isActive: boolean;
  /** True while a `tech` enemy jams it. */
  readonly isJammed: boolean;
  /** Gives the hero the visor. */
  grant(): void;
  canActivate(): boolean;
  /** Flips the visor; returns the new active state. */
  toggle(reason?: VisorToggleReason): boolean;
  setActive(active: boolean, reason?: VisorToggleReason): boolean;
  /** Reference-counted jamming keyed by the jammer's id. */
  setJammed(sourceId: string, jammed: boolean): void;
  /** Called once per simulation step. */
  update(dt: number): void;
}

export class NullVisorSystem implements IVisorSystem {
  readonly hasVisor = false;
  readonly isActive = false;
  readonly isJammed = false;
  grant(): void {}
  canActivate(): boolean {
    return false;
  }
  toggle(_reason?: VisorToggleReason): boolean {
    return false;
  }
  setActive(_active: boolean, _reason?: VisorToggleReason): boolean {
    return false;
  }
  setJammed(_sourceId: string, _jammed: boolean): void {}
  update(_dt: number): void {}
}

// ---- player combat ---------------------------------------------------------------------------

export type PlayerAttackId = 'light1' | 'light2' | 'light3' | 'heavy';

/**
 * Hero melee (TZ PlayerCombat): 3-hit light combo, heavy smash, soft lock-on with a short lunge,
 * combo counter. Damage uses balance.finalDamage() and goes through ctx.damage.deal().
 * Publishes `enemyDefeated`, `comboChanged`, `attackStarted`, `attackHit`.
 */
export interface IPlayerCombat {
  /** Current combo counter (resets after comboResetTime or on taking damage). */
  readonly comboCount: number;
  /** Seconds left before the combo resets. */
  readonly comboTimeLeft: number;
  readonly isAttacking: boolean;
  /** Attack in progress, null when idle. */
  readonly currentAttack: PlayerAttackId | null;
  /** Soft lock-on target of the attack in progress. */
  readonly target: Combatant | null;
  /** Adds to the combo (hits, good deeds). */
  addCombo(amount: number, reason?: string): void;
  resetCombo(reason?: string): void;
  /** Aborts the attack in progress (stun, knock-down, state change). */
  cancel(): void;
  /** Called once per simulation step, after PlayerController. */
  update(dt: number): void;
}

export class NullPlayerCombat implements IPlayerCombat {
  readonly comboCount = 0;
  readonly comboTimeLeft = 0;
  readonly isAttacking = false;
  readonly currentAttack = null;
  readonly target = null;
  addCombo(_amount: number, _reason?: string): void {}
  resetCombo(_reason?: string): void {}
  cancel(): void {}
  update(_dt: number): void {}
}

// ---- enemies -----------------------------------------------------------------------------------

export interface EnemySpawnOptions {
  /** Enemy level; default = definition baseLevel + day bonus. */
  level?: number;
  facing?: number;
  /** Id of a FloorDefinition.patrolRoutes entry to walk. */
  patrolRoute?: string;
  /** Id of the FloorDefinition.enemyEntries door the enemy comes through. */
  entryId?: string;
  /** Wave this enemy belongs to. */
  waveId?: string;
  /** Start already aware of the hero (skips Patrol/Alert). */
  alerted?: boolean;
}

/** Public face of a live enemy. */
export interface EnemyHandle extends Combatant {
  /** Enemy type id from the registry. */
  readonly type: string;
  readonly level: number;
  readonly health: number;
  readonly maxHealth: number;
  /** Current AI state id ('Patrol' | 'Alert' | 'Chase' | 'Attack' | 'Stunned' | ...). */
  readonly aiState: string;
  /** True while knocked out (defeated but still lying in the scene). */
  readonly knockedOut: boolean;
  stun(seconds: number): void;
  /** Removes the enemy from the scene and the collision world. */
  despawn(): void;
}

export interface IEnemyManager {
  /** Spawns an enemy of a registered type. Returns null when the type is unknown or no level is loaded. */
  spawn(type: string, x: number, z: number, opts?: EnemySpawnOptions): EnemyHandle | null;
  /** Live enemies (including knocked-out ones that are still in the scene). */
  readonly enemies: readonly EnemyHandle[];
  /** Enemies that are still fighting. */
  readonly aliveCount: number;
  getById(id: number): EnemyHandle | undefined;
  /** Enemies within `radius` of a point, nearest first, appended to `out`. */
  queryRadius(center: Vec2, radius: number, out: EnemyHandle[]): EnemyHandle[];
  /** Removes every enemy (floor unload, restart). */
  clear(): void;
}

export class NullEnemyManager implements IEnemyManager {
  readonly enemies: readonly EnemyHandle[] = [];
  readonly aliveCount = 0;
  spawn(type: string, _x: number, _z: number, _opts?: EnemySpawnOptions): EnemyHandle | null {
    console.warn(`[Enemies] no enemy manager installed yet, cannot spawn "${type}"`);
    return null;
  }
  getById(_id: number): EnemyHandle | undefined {
    return undefined;
  }
  queryRadius(_center: Vec2, _radius: number, out: EnemyHandle[]): EnemyHandle[] {
    return out;
  }
  clear(): void {}
}

// ---- waves -------------------------------------------------------------------------------------

/**
 * Runs FloorDefinition.waves (TZ WaveManager). Publishes `waveStarted`, `waveCleared`,
 * `allWavesCleared`.
 */
export interface IWaveManager {
  /** True between start() and the last wave being cleared. */
  readonly active: boolean;
  /** Index of the running wave, -1 before the first. */
  readonly waveIndex: number;
  readonly waveCount: number;
  /** Enemies of the running wave that are still to spawn or still fighting. */
  readonly remaining: number;
  /** Starts the wave list of the loaded floor from the first wave. */
  start(): void;
  /** Stops spawning and forgets progress (floor unload, restart). */
  reset(): void;
}

export class NullWaveManager implements IWaveManager {
  readonly active = false;
  readonly waveIndex = -1;
  readonly waveCount = 0;
  readonly remaining = 0;
  start(): void {}
  reset(): void {}
}
