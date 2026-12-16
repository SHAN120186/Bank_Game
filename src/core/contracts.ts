import type * as THREE from 'three';
import type { EnemyAttackDefinition, EnemyAttackPhase, EnemyStats, EnemyTypeDefinition } from '../configs/EnemyDefinition';
import type { WaveDefinition, WaveGroup } from '../configs/WaveDefinition';
import type { CircleBody } from '../level/CollisionWorld';
import type { CharacterRig } from '../render/CharacterRig';
import type { DamageKind, IDamageable, Team } from './Damage';
import type { LocParams } from './Loc';
import type { Vec2, Vec3 } from './types';

/**
 * Contracts of the gameplay parts around the engine core: hero combat, visor, enemies,
 * projectiles, waves, score and flow. The core ships harmless defaults (the Null classes) so
 * everything runs without them; the real implementations are installed by plugins:
 *
 *   src/player/combat.plugin.ts   ctx.player.combat = new PlayerCombat(ctx); ctx.player.visor = new VisorSystem(ctx)
 *   src/ai/ai.plugin.ts           ctx.services.provide('enemies', ...); ctx.services.provide('projectiles', ...)
 *   src/level/waves.plugin.ts     ctx.services.provide('waves', new WaveManager(ctx))
 *   src/flow/score.plugin.ts      ctx.services.provide('score', new ScoreManager(ctx))
 *   src/flow/flow.plugin.ts       ctx.services.provide('flow', new FlowDirector(ctx))   (priority -100: replaceable)
 */

/** A character that takes part in fights (hero, enemies, colleagues). */
export interface Combatant extends IDamageable {
  /** 'player', an enemy type id, or 'colleague'. */
  readonly kind: string;
  /** Yaw in radians (see yawToDir in types.ts). */
  readonly facing: number;
  /** Collision radius and height in metres: the capsule every hit test uses. */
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
 * second while off. Publishes `visorToggled`. Keeps PlayerStats.isVisorActive in sync and
 * drives ctx.services.visorFx / arMarkers / audio.setVisorFilter.
 */
export interface IVisorSystem {
  /** True once the hero owns the visor (picked up in the routine intro, or granted by a debug flag). */
  readonly hasVisor: boolean;
  readonly isActive: boolean;
  /** True while a `tech` enemy jams it. */
  readonly isJammed: boolean;
  /** Gives the hero the visor. `persist` (default true) also records it in the save profile. */
  grant(persist?: boolean): void;
  /** Takes the visor away again (new game, tests). Switches it off first. */
  revoke(): void;
  canActivate(): boolean;
  /** Flips the visor; returns the new active state. */
  toggle(reason?: VisorToggleReason): boolean;
  /** Returns the resulting active state (switching on can be refused). */
  setActive(active: boolean, reason?: VisorToggleReason): boolean;
  /** Reference-counted jamming keyed by the jammer's id. */
  setJammed(sourceId: string, jammed: boolean): void;
  /** Called once per simulation step. */
  update(dt: number): void;
}

export class NullVisorSystem implements IVisorSystem {
  readonly hasVisor: boolean = false;
  readonly isActive: boolean = false;
  readonly isJammed: boolean = false;
  grant(_persist?: boolean): void {}
  revoke(): void {}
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
/** 'windup' until the hit frame, 'active' while the arc sweep is live, 'recovery' afterwards. */
export type PlayerAttackPhase = 'idle' | 'windup' | 'active' | 'recovery';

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
  readonly phase: PlayerAttackPhase;
  /** Soft lock-on target of the attack in progress (kept for a moment afterwards). */
  readonly target: Combatant | null;
  /** Seconds of hit-stop left (the swing is frozen on impact). */
  readonly hitStopLeft: number;
  /** Starts an attack as if the button was pressed (tutorials, tests). False when it cannot start now. */
  startAttack(kind: 'light' | 'heavy'): boolean;
  /** Blocks/unblocks attacking under a named reason ('routine', 'cutscene', 'carrying'). */
  setEnabled(reason: string, enabled: boolean): void;
  /** Adds to the combo (hits, good deeds). */
  addCombo(amount: number, reason?: string): void;
  resetCombo(reason?: string): void;
  /** Aborts the attack in progress (stun, knock-down, state change). */
  cancel(): void;
  /** Called once per simulation step, after PlayerController. */
  update(dt: number): void;
}

export class NullPlayerCombat implements IPlayerCombat {
  readonly comboCount: number = 0;
  readonly comboTimeLeft: number = 0;
  readonly isAttacking: boolean = false;
  readonly currentAttack: PlayerAttackId | null = null;
  readonly phase: PlayerAttackPhase = 'idle';
  readonly target: Combatant | null = null;
  readonly hitStopLeft: number = 0;
  startAttack(_kind: 'light' | 'heavy'): boolean {
    return false;
  }
  setEnabled(_reason: string, _enabled: boolean): void {}
  addCombo(_amount: number, _reason?: string): void {}
  resetCombo(_reason?: string): void {}
  cancel(): void {}
  update(_dt: number): void {}
}

// ---- enemies -----------------------------------------------------------------------------------

export interface EnemySpawnOptions {
  /** Enemy level; default = definition baseLevel + day bonus. */
  level?: number;
  /** Added to the default level (wave groups use it). Ignored when `level` is given. */
  levelBonus?: number;
  facing?: number;
  /** Id of a FloorDefinition.patrolRoutes entry to walk. */
  patrolRoute?: string;
  /**
   * Id of the FloorDefinition.enemyEntries door the enemy comes through: it appears at the
   * entry's `outside` point (x and z of spawn() are ignored) and walks in.
   */
  entryId?: string;
  /** Wave this enemy belongs to. */
  waveId?: string;
  /** Start already aware of the hero (skips Patrol/Alert). */
  alerted?: boolean;
  /** Id of the enemy that deployed or summoned this one. */
  ownerId?: number;
}

/**
 * Public face of a live enemy: what hooks, gadgets, the HUD and tests work with. The standard
 * state machine uses exactly this API too, so a type's hooks can do whatever the built-in
 * states do.
 */
export interface EnemyHandle extends Combatant {
  /** Enemy type id from the registry. */
  readonly type: string;
  readonly definition: EnemyTypeDefinition;
  readonly level: number;
  readonly health: number;
  /** Fixed at spawn: the definition's maxHealth after level and day scaling (phases and overrides do not change it). */
  readonly maxHealth: number;
  /** Effective stats: the definition's, with the current phase and setStatOverrides() applied. */
  readonly stats: Readonly<EnemyStats>;
  /** Damage of an attack with damageScale 1: the effective stats.attackDamage after level and day scaling. */
  readonly attackDamage: number;
  readonly rig: CharacterRig;
  readonly waveId: string | null;
  readonly ownerId: number | null;

  // ---- state machine ----
  /** Current AI state id ('Patrol' | 'Alert' | 'Chase' | 'Attack' | 'Stunned' | 'Downed' | a custom one). */
  readonly aiState: string;
  readonly timeInState: number;
  /** True once knocked out (the body may still lie in the scene). */
  readonly knockedOut: boolean;
  /** Switches the AI state; false when the state is unknown or the enemy is knocked out. */
  setState(state: string): boolean;

  // ---- perception ----
  /** Who the enemy fights (the hero by default). */
  target: Combatant | null;
  /** Centre-to-centre distance to the target; Infinity without one. */
  readonly distanceToTarget: number;
  /** Clear line of sight to the target right now. */
  readonly canSeeTarget: boolean;
  /**
   * True when an attack from here could land: in sight and, for a melee enemy, with no wall or
   * glass partition in the way of the swing. The standard Chase / Attack states use this.
   */
  readonly canReachTarget: boolean;
  /** Makes the enemy aware of a target at once (hit from behind, a shout from an ally). */
  alert(target?: Combatant): void;

  // ---- attacks ----
  /** Attack in progress, null otherwise. */
  readonly currentAttack: EnemyAttackDefinition | null;
  readonly attackPhase: EnemyAttackPhase;
  /** True while the wind-up telegraph is shown. */
  readonly telegraphing: boolean;
  readonly hasAttackToken: boolean;
  /** Seconds until the next attack may start. */
  readonly attackCooldownLeft: number;
  /** Starts an attack by id (default: chosen like the state machine does). False when it cannot start. */
  startAttack(attackId?: string): boolean;
  /** Aborts the attack in progress and gives the token back. */
  cancelAttack(): void;

  // ---- defence ----
  /** True while the frontal guard is up. */
  readonly isGuarding: boolean;
  setGuard(up: boolean): void;
  /** Index into definition.phases (0 without phases). */
  readonly phase: number;
  /** Extra stat overrides on top of the phase (buff auras, scripted changes); null removes them. */
  setStatOverrides(source: string, overrides: Partial<EnemyStats> | null): void;
  /** Cancels all incoming hits for a while. */
  setInvulnerable(seconds: number): void;
  heal(amount: number): number;
  /** Staggers the enemy (default: stats.stunDuration). */
  stun(seconds?: number): void;
  /** Knocks the enemy out without a hit (debug, scripts). */
  knockOut(sourceId?: string): void;

  // ---- movement ----
  /** Follows a navigation path to a point at `speed`. Returns true on arrival. */
  navigateTo(x: number, z: number, speed: number, dt: number): boolean;
  /** Steers straight to a point at `speed` (with separation from other enemies). Returns true on arrival. */
  moveTowards(x: number, z: number, speed: number, dt: number): boolean;
  /** Turns towards a point at stats.turnSpeed (or at once). */
  faceTowards(x: number, z: number, dt: number, instant?: boolean): void;
  /** Forced motion on top of steering: knock-back, lunges. */
  addImpulse(vx: number, vz: number, duration: number): void;

  /** Free storage for hooks (timers, flags); cleared on despawn. */
  readonly memory: Record<string, unknown>;
  /** Removes the enemy from the scene and the collision world. */
  despawn(): void;
}

/** The shared limit on simultaneous attackers: an enemy needs tokens to start an attack. */
export interface IAttackTokens {
  /** Tokens that exist. */
  capacity: number;
  readonly inUse: number;
  readonly available: number;
  /** Takes `cost` tokens for an owner (or confirms the ones it already holds). False when there are not enough. */
  request(ownerId: number, cost?: number): boolean;
  release(ownerId: number): void;
  holds(ownerId: number): boolean;
  clear(): void;
}

export interface IEnemyManager {
  /** Spawns an enemy of a registered type. Returns null when the type is unknown or no level is loaded. */
  spawn(type: string, x: number, z: number, opts?: EnemySpawnOptions): EnemyHandle | null;
  /** Live enemies (including knocked-out ones that are still in the scene). */
  readonly enemies: readonly EnemyHandle[];
  /** Enemies that are still fighting. */
  readonly aliveCount: number;
  readonly tokens: IAttackTokens;
  getById(id: number): EnemyHandle | undefined;
  /** Fighting enemies within `radius` of a point, nearest first, appended to `out`. */
  queryRadius(center: Vec2, radius: number, out: EnemyHandle[]): EnemyHandle[];
  /** Knocks out every fighting enemy (debug). Returns how many. */
  knockOutAll(sourceId?: string): number;
  /** Removes every enemy (floor unload, restart). */
  clear(): void;
}

class NullAttackTokens implements IAttackTokens {
  capacity = 0;
  readonly inUse: number = 0;
  readonly available: number = 0;
  request(_ownerId: number, _cost?: number): boolean {
    return false;
  }
  release(_ownerId: number): void {}
  holds(_ownerId: number): boolean {
    return false;
  }
  clear(): void {}
}

export class NullEnemyManager implements IEnemyManager {
  readonly enemies: readonly EnemyHandle[] = [];
  readonly aliveCount: number = 0;
  readonly tokens: IAttackTokens = new NullAttackTokens();
  spawn(type: string, _x: number, _z: number, _opts?: EnemySpawnOptions): EnemyHandle | null {
    console.warn(`[Enemies] no enemy manager installed, cannot spawn "${type}"`);
    return null;
  }
  getById(_id: number): EnemyHandle | undefined {
    return undefined;
  }
  queryRadius(_center: Vec2, _radius: number, out: EnemyHandle[]): EnemyHandle[] {
    return out;
  }
  knockOutAll(_sourceId?: string): number {
    return 0;
  }
  clear(): void {}
}

// ---- projectiles -------------------------------------------------------------------------------

export interface ProjectileSpec {
  /** Who fired it (gets the credit and is where a reflected shot flies back to); null for traps. */
  owner: Combatant | null;
  /** The team that fired it: the shot hits everyone who is not on this team. */
  team: Team;
  /** Start position; `y` is the flight height (default 1.25). */
  x: number;
  z: number;
  y?: number;
  /** Flight direction on the floor plane (need not be normalised). */
  dirX: number;
  dirZ: number;
  /** m/s. Keep it slow (6..12) so the shot can be seen and dodged. */
  speed: number;
  radius: number;
  /** Seconds until it fizzles out. */
  lifetime: number;
  damage: number;
  /** Damage kind of the hit. Default 'projectile'. */
  kind?: DamageKind;
  stun?: number;
  knockback?: number;
  /** Hex colour of the shot. */
  color?: number;
  sourceId?: string;
  tags?: readonly string[];
  /** Default true. */
  reflectable?: boolean;
}

/** Read-only view of a flying projectile. */
export interface ProjectileState {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly speed: number;
  readonly radius: number;
  readonly team: Team;
  readonly reflected: boolean;
  readonly sourceId: string;
}

/**
 * Pooled straight-flying projectiles. They stop at walls (CollisionLayer.Projectile), hit through
 * the damage pipeline, and turn round when reflected: by an interceptor calling info.reflect(),
 * or by reflectArc() (the hero's swing).
 */
export interface IProjectileSystem {
  /** Fires a projectile; returns its id, or null when the pool is exhausted or no floor is loaded. */
  fire(spec: ProjectileSpec): number | null;
  /** Number of projectiles in flight. */
  readonly activeCount: number;
  /** Projectiles in flight (the array and its objects are reused: do not keep them). */
  list(): readonly ProjectileState[];
  /**
   * Sends back every reflectable hostile projectile inside a sector (centre, facing yaw, range,
   * full arc in degrees). They now belong to `newOwner`. Returns how many were reflected.
   */
  reflectArc(x: number, z: number, facing: number, range: number, arcDeg: number, newOwner: Combatant): number;
  /** Removes every projectile (floor unload). */
  clear(): void;
}

export class NullProjectileSystem implements IProjectileSystem {
  readonly activeCount: number = 0;
  fire(_spec: ProjectileSpec): number | null {
    return null;
  }
  list(): readonly ProjectileState[] {
    return [];
  }
  reflectArc(_x: number, _z: number, _facing: number, _range: number, _arcDeg: number, _newOwner: Combatant): number {
    return 0;
  }
  clear(): void {}
}

// ---- waves -------------------------------------------------------------------------------------

/**
 * Runs FloorDefinition.waves (TZ WaveManager). Publishes `waveStarted`, `waveCleared`,
 * `allWavesCleared` (the floor is clear) and `waveReinforcements`.
 */
export interface IWaveManager {
  /** True between start() and the last wave being cleared. */
  readonly active: boolean;
  /** Index of the running wave, -1 before the first. */
  readonly waveIndex: number;
  /**
   * Number of waves of the loaded floor. Set as soon as the floor is loaded (not only at
   * start()): exits with `requiresClear` stay locked while it is > 0 and until `allWavesCleared`.
   */
  readonly waveCount: number;
  /** Enemies of the running wave that are still to spawn or still fighting. */
  readonly remaining: number;
  /** Enemies of the running wave that are in the hall and fighting. */
  readonly aliveCount: number;
  /** True once every wave of the floor has been cleared. */
  readonly cleared: boolean;
  /** Enemy type ids named by the floor's waves that are not registered (their groups are skipped). */
  readonly skippedTypes: readonly string[];
  /**
   * The wave list in use: the floor's own (or the one given to load()) without the waves that have
   * no spawnable group. Look a wave up here by id, not in ctx.level.waves.
   */
  readonly waves: readonly WaveDefinition[];
  /** Starts the wave list of the loaded floor from the first wave. */
  start(): void;
  /**
   * Replaces the wave list of the loaded floor until the floor is unloaded (tests, scripted
   * encounters, a director that builds its own waves). Progress is reset; call start() to run it.
   * `null` returns to the floor's own list.
   */
  load(waves: readonly WaveDefinition[] | null): void;
  /**
   * Adds groups to the running wave (a boss calling for help). They spawn through the entries like
   * any group and the wave is not cleared until they are down. Returns how many enemies were queued
   * (0 when no wave is running or every type is unknown).
   */
  requestReinforcements(groups: readonly WaveGroup[], sourceId?: number): number;
  /** Stops spawning and forgets progress (floor unload, restart). */
  reset(): void;
}

export class NullWaveManager implements IWaveManager {
  readonly active: boolean = false;
  readonly waveIndex: number = -1;
  readonly waveCount: number = 0;
  readonly remaining: number = 0;
  readonly aliveCount: number = 0;
  readonly cleared: boolean = false;
  readonly skippedTypes: readonly string[] = [];
  readonly waves: readonly WaveDefinition[] = [];
  start(): void {}
  load(_waves: readonly WaveDefinition[] | null): void {}
  requestReinforcements(_groups: readonly WaveGroup[], _sourceId?: number): number {
    return 0;
  }
  reset(): void {}
}

// ---- score and karma -----------------------------------------------------------------------------

/** What happened on the current floor; reset when a run starts on a floor. */
export interface FloorStats {
  floorId: string | null;
  /** Simulated seconds on the floor (ctx.run.floorTime at the moment of reading). */
  time: number;
  maxCombo: number;
  enemiesDefeated: number;
  /** Colleagues freed. */
  rescued: number;
  damageTaken: number;
  hitsTaken: number;
  /** Bank property the hero smashed (count and its value). */
  propertyBroken: number;
  propertyValue: number;
  /** Earned on this floor. */
  score: number;
  xp: number;
  currency: number;
  goodDeeds: number;
  badDeeds: number;
}

/**
 * Score, XP, karma and currency (TZ ScoreManager). It listens to the event bus (`enemyDefeated`,
 * `waveCleared`, `comboChanged`, `playerDamaged`, `hostageRescued`, `propertyBroken`); combat
 * never calls it. Everything is scaled by balance.actionScore():
 *   Score = Base x (1 + 0.1 x ComboCount) x KarmaMultiplier.
 */
export interface IScoreManager {
  /** ctx.run.score */
  readonly score: number;
  /** ctx.run.karmaMultiplier, 1.0 .. 3.0 */
  readonly karma: number;
  /** Live statistics of the current floor (`time` is filled in on reading). */
  readonly floorStats: Readonly<FloorStats>;
  /** Adds score for an action through the formula. Returns the points added. */
  addScore(baseActionScore: number, reason: string, comboCount?: number): number;
  /** Grants XP for an action through the same formula. Returns the XP added. */
  addActionXp(baseXp: number, reason: string, comboCount?: number): number;
  /** Adds "bonuses" (the upgrade currency). Returns the amount added. */
  addCurrency(amount: number, reason: string): number;
  /** Changes karma by a raw delta (clamped to 1..3). Returns the new value. */
  addKarma(delta: number, reason: string): number;
  /** A good deed (rescue, mercy, tidy work): karma up by weight x balance.karmaGoodDeed x the hero's karmaGainMultiplier stat. */
  goodDeed(id: string, weight?: number): number;
  /** A bad deed (smashed property, a hurt colleague): karma down by weight x balance.karmaBadDeed. */
  badDeed(id: string, weight?: number): number;
  resetFloorStats(floorId: string | null): void;
}

export function createFloorStats(floorId: string | null = null): FloorStats {
  return {
    floorId,
    time: 0,
    maxCombo: 0,
    enemiesDefeated: 0,
    rescued: 0,
    damageTaken: 0,
    hitsTaken: 0,
    propertyBroken: 0,
    propertyValue: 0,
    score: 0,
    xp: 0,
    currency: 0,
    goodDeeds: 0,
    badDeeds: 0,
  };
}

export class NullScoreManager implements IScoreManager {
  readonly score: number = 0;
  readonly karma: number = 1;
  readonly floorStats: Readonly<FloorStats> = createFloorStats();
  addScore(_baseActionScore: number, _reason: string, _comboCount?: number): number {
    return 0;
  }
  addActionXp(_baseXp: number, _reason: string, _comboCount?: number): number {
    return 0;
  }
  addCurrency(_amount: number, _reason: string): number {
    return 0;
  }
  addKarma(_delta: number, _reason: string): number {
    return 1;
  }
  goodDeed(_id: string, _weight?: number): number {
    return 1;
  }
  badDeed(_id: string, _weight?: number): number {
    return 1;
  }
  resetFloorStats(_floorId: string | null): void {}
}

// ---- flow ----------------------------------------------------------------------------------------

/**
 * Where the shift is. The foundation director uses 'idle' (outside a run, or a routine that has
 * not become a fight yet), 'fighting' (waves run or are about to), 'cleared' (the floor is clear,
 * the exit is open), 'defeated' (between the hero's knock-out and the GameOver screen) and
 * 'transition' (between floors: MissionSummary / UpgradeHub). 'routine' is reserved for a director
 * with a routine intro. Another module may add phases by declaration merging:
 *
 *   declare module '../core/contracts' { interface FlowPhases { cutscene: true } }
 */
export interface FlowPhases {
  idle: true;
  routine: true;
  fighting: true;
  cleared: true;
  defeated: true;
  transition: true;
}
export type FlowPhase = keyof FlowPhases;

/** One line of the "what to do now" list (routine tasks, "reach the lift", ...). The HUD draws them. */
export interface FlowObjective {
  /** Stable id, unique in the list. */
  id: string;
  /** Loc key of the text and its parameters. */
  textKey: string;
  params?: LocParams;
  /** Optional counter ("2 / 3 colleagues greeted"). */
  progress?: number;
  goal?: number;
  done: boolean;
  /** World position the objective points at (edge arrow, AR marker); omit for none. */
  position?: Vec3;
}

export type FlowOutcome = 'cleared' | 'defeated' | 'victory';

/**
 * Payload of the GameOver, MissionSummary, UpgradeHub and Victory states
 * (`gameStateChanged.payload`, `UIScreen.onShow(payload)`). Everything a results screen shows.
 */
export interface FlowScreenPayload {
  floorId: string | null;
  /** Numbers of the floor that just ended (a copy). */
  stats: FloorStats;
  /** ctx.run.day at the moment the screen opened. */
  day: number;
  /** ctx.run.score (the whole run so far). */
  totalScore: number;
  /** The floor advance() leads to; null when the day (or the game) ends here. */
  nextFloorId: string | null;
  /** True when the floor that ended was the last one of the day: advance() starts the next day. */
  lastFloorOfDay: boolean;
  outcome: FlowOutcome;
}

/**
 * The flow director decides what happens between the big moments: Play, Continue, floor cleared,
 * hero knocked out, exit used, the screens between floors. Screens and interactables talk to this
 * interface only, so the flow can be replaced (routine intro, day loop, story) without touching them:
 *
 *   ctx.services.flow.startShift();      // main menu "New game" / "Play"
 *   ctx.services.flow.continueShift();   // main menu "Continue" (enabled when flow.canContinue)
 *   ctx.services.flow.restartFloor();    // game-over "Restart"
 *   ctx.services.flow.advance();         // "Continue" on the summary and upgrade-hub screens
 *
 * To replace the foundation director, ship a plugin with the id 'flow' (see src/flow/flow.plugin.ts,
 * which has priority -100) that provides its own implementation.
 */
export interface IFlowDirector {
  readonly phase: FlowPhase;
  /** True when the save holds a run that continueShift() can resume (save.data.hasProgress). */
  readonly canContinue: boolean;
  /**
   * The current objectives, most important first; empty when there is nothing to tell. A director
   * that changes the list publishes `objectivesChanged`. Treat the array as read-only.
   */
  readonly objectives: readonly FlowObjective[];
  /** False: starting a run does not start the floor's waves (tests, the routine intro). Default true. */
  autoStartWaves: boolean;
  /** Debug flag: the hero is given the visor at the start of a fight. Default true until the routine intro hands it over. */
  grantVisorAtStart: boolean;
  /**
   * The state a shift starts in. 'ActionMode' (default): straight into the fight. 'BankRoutine':
   * the routine comes first and calls beginFight() when the Auditors arrive.
   */
  startState: 'ActionMode' | 'BankRoutine';
  /**
   * A NEW run: day 1, the first floor (or `floorId`), score 0, karma 1, a full hero. The career
   * (level, XP, upgrades, currency) is kept unless `resetCareer` is true, which wipes the saved
   * profile first (a "New game" that the menu has confirmed with the player).
   */
  startShift(floorId?: string, options?: { resetCareer?: boolean }): void;
  /**
   * Resumes the saved run: profile.day, the floor at profile.floorIndex, the saved score and
   * karma. Without saved progress it behaves like startShift().
   */
  continueShift(): void;
  /**
   * Turns a run that is not fighting yet into the fight: state ActionMode, phase 'fighting', the
   * visor when grantVisorAtStart, and the floor's waves from the first one when autoStartWaves.
   * A run that starts in ActionMode does this by itself; a run that starts in BankRoutine stays
   * out of the fight until the routine calls it (the Auditors arrive). No effect while already
   * fighting or after the hero's knock-out.
   */
  beginFight(): void;
  /** Rebuilds the current floor and starts it again with a fresh hero; what the attempt earned is taken back. */
  restartFloor(): void;
  /** Stands the hero up at the floor's respawn point without rebuilding the floor (waves keep their progress). */
  respawn(): void;
  /**
   * The exit of a cleared floor was used: ends the floor and opens the MissionSummary state with a
   * FlowScreenPayload (`toFloor`, or without one the next floor in play order, becomes
   * payload.nextFloorId).
   */
  proceed(toFloor?: string | null): void;
  /**
   * Leaves a between-floors screen: MissionSummary -> UpgradeHub -> the next floor, or after the
   * last floor of the day the first floor of the next day (`dayStarted`). In GameOver / Victory it
   * restarts the floor. No effect during play.
   */
  advance(): void;
  returnToMenu(): void;
}

/** What NullFlowDirector needs from the game. */
export interface FlowGameHooks {
  startRun(options?: { floorId?: string; newGame?: boolean; state?: 'ActionMode' | 'BankRoutine' }): void;
  returnToMenu(): void;
}

export class NullFlowDirector implements IFlowDirector {
  readonly phase: FlowPhase = 'idle';
  readonly canContinue: boolean = false;
  readonly objectives: readonly FlowObjective[] = [];
  autoStartWaves = true;
  grantVisorAtStart = false;
  startState: 'ActionMode' | 'BankRoutine' = 'ActionMode';
  /** Without a director the buttons still work: they call the game directly. */
  constructor(private readonly game: FlowGameHooks | null = null) {}
  startShift(floorId?: string, _options?: { resetCareer?: boolean }): void {
    this.game?.startRun({ floorId, newGame: true, state: this.startState });
  }
  continueShift(): void {
    this.startShift();
  }
  beginFight(): void {}
  restartFloor(): void {
    this.game?.startRun();
  }
  respawn(): void {}
  proceed(_toFloor?: string | null): void {}
  advance(): void {
    this.game?.startRun();
  }
  returnToMenu(): void {
    this.game?.returnToMenu();
  }
}
