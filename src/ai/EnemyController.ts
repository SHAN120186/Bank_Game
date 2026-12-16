import type * as THREE from 'three';
import { dayScaling, enemyLevelFactor } from '../configs/balance';
import type {
  EnemyAttackDefinition,
  EnemyAttackPhase,
  EnemyBehaviourHooks,
  EnemyMoveIntent,
  EnemyStats,
  EnemyTypeDefinition,
} from '../configs/EnemyDefinition';
import type { EnemyBody } from '../configs/EnemyDefinition';
import type { EnemyEntryDef, PatrolRoute } from '../configs/FloorDefinition';
import type { Combatant, EnemyHandle, EnemySpawnOptions } from '../core/contracts';
import { DamageInterceptorList, teamsHostile, type DamageInfo, type DamageInterceptor, type DamageTarget, type Team } from '../core/Damage';
import type { GameContext } from '../core/GameContext';
import type { ARMarkerHandle } from '../core/services';
import { StateMachine, type State } from '../core/StateMachine';
import { angleDelta, approachAngle, dirToYaw, lerp, wrapAngle, type Vec2 } from '../core/types';
import { CollisionLayer, createRayHit, type CircleBody } from '../level/CollisionWorld';
import type { Level } from '../level/Level';
import type { NavPath } from '../level/NavGrid';
import type { CharacterRig } from '../render/CharacterRig';
import type { AttackTokenPool } from './AttackTokens';
import { STANDARD_ENEMY_STATES } from './EnemyStates';
import { EnemyVisuals, type EnemyVisualKit } from './EnemyVisuals';

const DEG = Math.PI / 180;
/** A timer one step on. A leftover smaller than rounding noise is zero, so 1.5 s is exactly 90 steps. */
const countDown = (left: number, dt: number): number => (left - dt > 1e-9 ? left - dt : 0);
/** Share of the 'attackHeavy' animation that lies before its hit frame (see ATTACK_ANIM_WINDOWS). */
const SWING_HIT_FRACTION = 0.46;
/** Colours of the body flash: an ordinary hit, a critical one (never white: it vanishes on marble). */
const HIT_FLASH = 0xff5a24;
const CRIT_FLASH = 0xffc21e;
/** Length of a knocked-out body on the floor, metres (it falls backwards). */
const BODY_LENGTH = 1.8;

/** Turns tried for the fall of a knocked-out body: as it stands, to either side, about face. */
const FALL_TURNS: readonly number[] = [0, Math.PI / 2, -Math.PI / 2, Math.PI];

interface Impulse {
  vx: number;
  vz: number;
  timeLeft: number;
}

/** What an enemy needs from the manager that owns it. */
export interface EnemyHost {
  readonly ctx: GameContext;
  readonly kit: EnemyVisualKit;
  readonly tokens: AttackTokenPool;
  /** Every live enemy, in spawn order. */
  readonly all: readonly EnemyController[];
  /** Makes Patrol-state allies within `radius` of `source` aware of `target`. */
  alertAllies(source: EnemyController, target: Combatant, radius: number): void;
  /** Every other enemy that is not attacking waits at least `seconds` before its next attack. */
  staggerAttacks(source: EnemyController, seconds: number): void;
  onDowned(enemy: EnemyController): void;
  onDespawned(enemy: EnemyController): void;
}

/**
 * One live enemy: body, rig, health, a generic StateMachine over the standard AI states (plus
 * any states its type adds), the attack sequence (wind-up telegraph -> active frames -> recovery),
 * guard / weak point / phases, and the steering helpers the states use.
 *
 * It implements EnemyHandle, and the standard states in EnemyStates.ts only use that same public
 * surface plus a few `ai*` helpers, so everything a built-in state does is open to a type's hooks.
 */
export class EnemyController implements EnemyHandle {
  readonly team: Team = 'enemy';
  readonly kind: string;
  readonly type: string;
  readonly level: number;
  readonly maxHealth: number;
  readonly position: Vec2 = { x: 0, z: 0 };
  readonly rig: CharacterRig;
  readonly waveId: string | null;
  readonly ownerId: number | null;
  readonly memory: Record<string, unknown> = {};
  readonly fsm: StateMachine<string, EnemyController>;
  readonly visuals: EnemyVisuals;
  body: CircleBody | null = null;
  facing = 0;
  target: Combatant | null = null;

  /** True from spawn until the enemy has walked in through its entry door. */
  entering = false;
  /** Spawned already aware of the hero: goes straight to Chase after entering. */
  readonly aggressive: boolean;
  /** Where the target was last known to be (the search point after losing it). */
  readonly lastKnown: Vec2 = { x: 0, z: 0 };
  hasLastKnown = false;
  /** Patrol bookkeeping (used by the Patrol state). */
  route: PatrolRoute | null = null;
  routeIndex = 0;
  routeStep = 1;
  waitLeft = 0;
  searchTime = 0;
  /** +1 / -1: which way this enemy circles while it waits for an attack token. */
  circleDir: number;
  /** Seconds of stun left (the Stunned state counts it down). */
  stunLeft = 0;
  /** Downed bookkeeping. */
  downedTime = 0;
  tiedUp = false;

  private _health: number;
  private _stats: EnemyStats;
  /** Level and day multiplier on stats.attackDamage. */
  private readonly damageFactor: number;
  private readonly overrides = new Map<string, Partial<EnemyStats>>();
  private _phase = 0;
  private _knockedOut = false;
  private despawned = false;
  private readonly interceptors = new DamageInterceptorList();
  private readonly hooks: EnemyBehaviourHooks;
  private readonly level3d: Level;

  private attack: EnemyAttackDefinition | null = null;
  private _attackPhase: EnemyAttackPhase = 'none';
  private attackTime = 0;
  private attackResolved = false;
  /** Targets an area attack has already reached (each once per attack). */
  private readonly areaHit: number[] = [];
  private readonly reached: DamageTarget[] = [];
  private readonly isHostile = (t: DamageTarget): boolean => t !== this && teamsHostile(this.team, t.team);
  private lunged = false;
  private shotsFired = 0;
  private cooldownLeft = 0;
  private readonly attackCooldowns: number[];
  private readonly usable: EnemyAttackDefinition[] = [];
  private readonly weights: number[] = [];

  private guardUp: boolean;
  private guardRecoverLeft = 0;
  private invulnerableLeft = 0;
  private hitStopLeft = 0;
  private auraLeft = 0;
  private readonly allies: EnemyHandle[] = [];

  private readonly impulses: Impulse[] = [];
  private moveX = 0;
  private moveZ = 0;
  private faced = false;
  private _speed = 0;
  private prevX = 0;
  private prevZ = 0;
  private prevFacing = 0;
  private readonly path: NavPath = { points: [], length: 0 };
  private pathIndex = 0;
  private hasPath = false;
  private pathDirect = true;
  private repathLeft = 0;
  private readonly pathGoal: Vec2 = { x: Infinity, z: Infinity };
  private readonly entryPoint: Vec2 = { x: 0, z: 0 };
  /** A point to walk to before the entry point (an enemy outside the hall going back to its door). */
  private entryVia: Vec2 | null = null;
  /** The custom body of a type with createBody (a drone, a turret); null for a plain humanoid. */
  private customBody: EnemyBody | null = null;
  private weakOpen = false;
  private readonly intent: EnemyMoveIntent = { x: 0, z: 0, speed: 0, direct: true };
  private stuckTime = 0;
  private entryTime = 0;

  private readonly fallHit = createRayHit();
  private marker: ARMarkerHandle | null = null;
  private weakMarker: ARMarkerHandle | null = null;
  private locomotion = '';

  constructor(
    readonly id: number,
    readonly definition: EnemyTypeDefinition,
    private readonly host: EnemyHost,
    level: Level,
    x: number,
    z: number,
    opts: EnemySpawnOptions,
  ) {
    const ctx = host.ctx;
    const def = definition;
    this.hooks = def.hooks ?? {};
    this.level3d = level;
    this.type = def.id;
    this.kind = def.id;
    this.waveId = opts.waveId ?? null;
    this.ownerId = opts.ownerId ?? null;
    this.aggressive = opts.alerted ?? false;
    this.circleDir = id % 2 === 0 ? 1 : -1;

    const day = dayScaling(ctx.run.day, ctx.config.balance);
    this.level = Math.max(1, Math.floor(opts.level ?? def.baseLevel + day.enemyLevelBonus + (opts.levelBonus ?? 0)));
    const factor = enemyLevelFactor(this.level, ctx.config.balance);
    this._stats = { ...def.stats };
    this.maxHealth = def.stats.maxHealth * factor * day.enemyHealthMultiplier;
    this._health = this.maxHealth;
    this.damageFactor = factor * day.enemyDamageMultiplier;
    this.attackCooldowns = def.attacks.map(() => 0);
    this.guardUp = def.guard !== undefined;
    this.refreshStats();

    // Where it appears: at the outside point of an entry door (then it walks in), or on the spot.
    let entry: EnemyEntryDef | undefined;
    if (opts.entryId) entry = level.getEnemyEntry(opts.entryId);
    if (entry) {
      x = entry.outside.x;
      z = entry.outside.z;
      this.entryPoint.x = entry.x;
      this.entryPoint.z = entry.z;
      this.entering = true;
      this.facing = wrapAngle(opts.facing ?? entry.facing);
    } else {
      this.facing = wrapAngle(opts.facing ?? 0);
    }
    if (opts.patrolRoute) this.route = level.getPatrolRoute(opts.patrolRoute) ?? null;

    this.rig = ctx.characters.create(def.appearance);
    this.rig.root.name = `enemy:${def.id}:${id}`;
    ctx.scene.add(this.rig.root);
    this.visuals = new EnemyVisuals(host.kit, this.rig, this._stats.height, () => ctx.services.vfx);

    this.body = level.collision.addBody({
      x,
      z,
      radius: this._stats.radius,
      height: this._stats.height,
      collidesWith: CollisionLayer.Move,
      pushability: 1,
      owner: this,
    });
    if (!entry) level.collision.resolveStatics(this.body);
    this.position.x = this.prevX = this.body.x;
    this.position.z = this.prevZ = this.body.z;
    this.prevFacing = this.facing;
    this.rig.root.position.set(this.position.x, 0, this.position.z);
    this.rig.root.rotation.y = this.facing;

    this.target = ctx.player;
    this.installInterceptors();
    this.addMarkers();
    if (def.createBody) {
      // Not a humanoid: the rig stays as the invisible skeleton (joints, animation state, cues)
      // and the type's own model stands in its place.
      this.rig.setBodyVisible(false);
      this.customBody = def.createBody(ctx, this);
      this.rig.root.add(this.customBody.root);
    }

    this.fsm = new StateMachine<string, EnemyController>(this);
    for (const [name, state] of Object.entries(STANDARD_ENEMY_STATES)) this.fsm.add(name, state);
    if (this.hooks.states) {
      for (const [name, custom] of Object.entries(this.hooks.states)) {
        const wrapped: State<string, EnemyController> = {
          enter: (e, from) => custom.enter?.(e, from, ctx),
          update: (e, dt) => custom.update?.(e, dt, ctx),
          exit: (e, to) => custom.exit?.(e, to, ctx),
        };
        this.fsm.add(name, wrapped);
      }
    }
    this.fsm.onTransition = (from, to) => {
      ctx.events.emit('enemyStateChanged', { enemyId: this.id, enemyType: this.type, from, to });
      this.hooks.onStateChanged?.(this, from, to, ctx);
    };
    this.fsm.start(this.aggressive && !this.entering ? 'Chase' : 'Patrol');
    this.hooks.onSpawn?.(this, ctx);
  }

  // ---- Combatant / EnemyHandle: identity ----------------------------------------------------------

  get alive(): boolean {
    return !this._knockedOut && !this.despawned;
  }
  get health(): number {
    return this._health;
  }
  get stats(): Readonly<EnemyStats> {
    return this._stats;
  }
  /** Follows the effective stats, so a phase or a buff that raises stats.attackDamage hits harder. */
  get attackDamage(): number {
    return this._stats.attackDamage * this.damageFactor;
  }
  get radius(): number {
    return this._stats.radius;
  }
  get height(): number {
    return this._stats.height;
  }
  get object3d(): THREE.Object3D {
    return this.rig.root;
  }
  get damageInterceptors(): readonly DamageInterceptor[] {
    return this.interceptors.items;
  }
  get isDespawned(): boolean {
    return this.despawned;
  }
  /** The game context (for states and hooks that only hold the controller). */
  get ctx(): GameContext {
    return this.host.ctx;
  }
  /** Planar speed of the last step, m/s. */
  get speed(): number {
    return this._speed;
  }

  // ---- state machine -------------------------------------------------------------------------------

  get aiState(): string {
    return this.fsm.currentOrNull ?? 'Patrol';
  }
  get timeInState(): number {
    return this.fsm.timeInState;
  }
  get knockedOut(): boolean {
    return this._knockedOut;
  }

  setState(state: string): boolean {
    if (this.despawned || !this.fsm.has(state)) return false;
    if (this._knockedOut && state !== 'Downed') return false;
    if (this.fsm.currentOrNull === state) return true;
    return this.fsm.transition(state);
  }

  // ---- perception ------------------------------------------------------------------------------------

  get distanceToTarget(): number {
    const t = this.target;
    if (!t) return Infinity;
    return Math.hypot(t.position.x - this.position.x, t.position.z - this.position.z);
  }

  get canSeeTarget(): boolean {
    const t = this.target;
    if (!t) return false;
    return this.level3d.collision.hasLineOfSight(this.position.x, this.position.z, t.position.x, t.position.z);
  }

  /**
   * True when an attack from here could land: a ranged enemy needs the target in sight, a melee
   * enemy also needs nothing in the way of the swing (a wall, a glass partition).
   */
  get canReachTarget(): boolean {
    const t = this.target;
    if (!t) return false;
    const world = this.level3d.collision;
    if (this._stats.preferredRange > 0) return world.hasLineOfSight(this.position.x, this.position.z, t.position.x, t.position.z);
    return world.meleeClear(this.position.x, this.position.z, t.position.x, t.position.z);
  }

  /** The TZ noticing rule: inside detectionRadius, inside the field of view (or very close), and in sight. */
  canNotice(target: Combatant): boolean {
    const ctx = this.host.ctx;
    const hooked = this.hooks.canNotice?.(this, target, ctx);
    if (hooked !== undefined) return hooked;
    if (!target.alive) return false;
    const dx = target.position.x - this.position.x;
    const dz = target.position.z - this.position.z;
    const d = Math.hypot(dx, dz);
    const stats = this._stats;
    if (d > stats.detectionRadius) return false;
    if (d > ctx.config.balance.enemyProximitySense) {
      const off = Math.abs(angleDelta(this.facing, dirToYaw(dx, dz)));
      if (off > (stats.fieldOfView / 2) * DEG) return false;
    }
    return this.level3d.collision.hasLineOfSight(this.position.x, this.position.z, target.position.x, target.position.z);
  }

  alert(target?: Combatant): void {
    if (this._knockedOut || this.despawned) return;
    if (target) this.target = target;
    if (!this.target || this.entering) return;
    this.rememberTarget();
    if (this.fsm.currentOrNull === 'Patrol') this.setState('Alert');
  }

  /** Stores where the target is now. */
  rememberTarget(): void {
    const t = this.target;
    if (!t) return;
    this.lastKnown.x = t.position.x;
    this.lastKnown.z = t.position.z;
    this.hasLastKnown = true;
  }

  // ---- attacks -----------------------------------------------------------------------------------------

  get currentAttack(): EnemyAttackDefinition | null {
    return this.attack;
  }
  get attackPhase(): EnemyAttackPhase {
    return this._attackPhase;
  }
  get telegraphing(): boolean {
    return this.attack !== null && this._attackPhase === 'windup';
  }
  get hasAttackToken(): boolean {
    return this.host.tokens.holds(this.id);
  }
  get attackCooldownLeft(): number {
    return this.cooldownLeft;
  }

  /** The attacks that could start right now: allowed by the phase, off cooldown, target in range and in sight. */
  usableAttacks(out: EnemyAttackDefinition[]): EnemyAttackDefinition[] {
    out.length = 0;
    const def = this.definition;
    const allowed = this.allowedAttacks();
    const d = this.distanceToTarget;
    let sight: boolean | null = null;
    for (let i = 0; i < def.attacks.length; i++) {
      const a = def.attacks[i] as EnemyAttackDefinition;
      if ((this.attackCooldowns[i] as number) > 0) continue;
      if (allowed && !allowed.includes(a.id)) continue;
      if (d > a.range || d < (a.minRange ?? 0)) continue;
      if (a.needsLineOfSight ?? a.kind === 'projectile') {
        if (sight === null) sight = this.canSeeTarget;
        if (!sight) continue;
      }
      out.push(a);
    }
    return out;
  }

  startAttack(attackId?: string): boolean {
    if (this._knockedOut || this.despawned || this.attack || !this.target) return false;
    const ctx = this.host.ctx;
    const def = this.definition;
    let attack: EnemyAttackDefinition | null | undefined;
    if (attackId !== undefined) {
      attack = def.attacks.find((a) => a.id === attackId);
    } else {
      const usable = this.usableAttacks(this.usable);
      attack = this.hooks.chooseAttack?.(this, usable, ctx);
      if (attack === undefined) {
        if (usable.length <= 1) attack = usable[0];
        else {
          this.weights.length = 0;
          for (const a of usable) this.weights.push(a.weight ?? 1);
          attack = usable[ctx.rng.weightedIndex(this.weights)];
        }
      }
    }
    if (!attack) return false;
    const cost = attack.tokens ?? def.attackTokens ?? 1;
    if (!this.host.tokens.request(this.id, cost)) return false;

    const stats = this._stats;
    this.attack = attack;
    this._attackPhase = 'windup';
    this.attackTime = 0;
    this.attackResolved = false;
    this.areaHit.length = 0;
    this.lunged = false;
    this.shotsFired = 0;
    const balance = ctx.config.balance;
    // In a group the pause before the next attack varies a little (seeded), so the enemies do not
    // swing in step. A lone enemy keeps its exact cooldown: that number is the design value.
    const jitter = balance.enemyCooldownJitter > 0 && this.hasCompany() ? ctx.rng.range(-balance.enemyCooldownJitter, balance.enemyCooldownJitter) : 0;
    this.cooldownLeft = stats.attackCooldown * (1 + jitter);
    // The others wait a beat, so two swings never land on the same step.
    if (balance.enemyAttackStagger > 0) this.host.staggerAttacks(this, balance.enemyAttackStagger);
    const index = def.attacks.indexOf(attack);
    if (index >= 0) this.attackCooldowns[index] = attack.cooldown ?? stats.attackCooldown;
    if (this.fsm.currentOrNull !== 'Attack') this.setState('Attack');

    const total = attack.windup + attack.active + attack.recover;
    if (attack.animation) this.rig.play(attack.animation, { duration: total, restart: true, fade: 0.08 });
    else this.rig.play('attackHeavy', { duration: attack.windup / SWING_HIT_FRACTION, restart: true, fade: 0.08 });
    this.rig.flash(0xffe2a8, 0.2);
    this.visuals.setTelegraph(attack, this.telegraphReach(attack), 0);
    ctx.services.audio.play('enemy.windup', { position: { x: this.position.x, y: 1.2, z: this.position.z } });
    ctx.events.emit('enemyAttackTelegraphed', { enemyId: this.id, enemyType: this.type, attackId: attack.id, windup: attack.windup });
    this.hooks.onAttackPhase?.(this, attack, 'windup', false, ctx);
    return true;
  }

  /** The next attack does not start for at least `seconds` (no effect on one in progress). */
  delayAttack(seconds: number): void {
    if (!this.attack && seconds > this.cooldownLeft) this.cooldownLeft = seconds;
  }

  cancelAttack(): void {
    if (this.attack) this.endAttack(true);
    else this.host.tokens.release(this.id);
  }

  /** Advances the attack in progress by one step. Called by the Attack state. */
  aiUpdateAttack(dt: number): void {
    const attack = this.attack;
    if (!attack) return;
    const ctx = this.host.ctx;
    const target = this.target;
    this.attackTime += dt;
    const t = this.attackTime;
    if (this._attackPhase === 'windup') {
      const balance = ctx.config.balance;
      const lungeTime = balance.enemyLungeTime;
      if (target && t < attack.windup * balance.enemyWindupTracking) this.faceTowards(target.position.x, target.position.z, dt);
      else this.faced = true;
      const lunge = attack.lunge ?? 0;
      if (lunge > 0 && !this.lunged && t >= attack.windup - lungeTime) {
        this.lunged = true;
        let gap = lunge;
        if (target) {
          const d = Math.hypot(target.position.x - this.position.x, target.position.z - this.position.z);
          gap = Math.min(lunge, Math.max(0, d - this.radius - target.radius - 0.3));
        }
        if (gap > 0.02) this.addImpulse((Math.sin(this.facing) * gap) / lungeTime, (Math.cos(this.facing) * gap) / lungeTime, lungeTime);
      }
      // The floor marking stays until the swing itself: its last moment is the brightest.
      this.visuals.setTelegraph(attack, this.telegraphReach(attack), t / attack.windup);
      if (t >= attack.windup - 1e-9) {
        this._attackPhase = 'active';
        this.visuals.setTelegraph(null);
        ctx.services.audio.play('enemy.swing', { position: { x: this.position.x, y: 1.2, z: this.position.z } });
        this.hooks.onAttackPhase?.(this, attack, 'active', false, ctx);
      }
    }
    if (this._attackPhase === 'active') {
      this.faced = true;
      if (this.hooks.performAttack?.(this, attack, dt, ctx) !== true) this.performAttack(attack);
      if (this.attack !== attack) return;
      if (t >= attack.windup + attack.active - 1e-9) {
        this._attackPhase = 'recovery';
        this.hooks.onAttackPhase?.(this, attack, 'recovery', false, ctx);
      }
    }
    if (this._attackPhase === 'recovery') {
      this.faced = true;
      if (t >= attack.windup + attack.active + attack.recover - 1e-9) this.endAttack(false);
    }
  }

  // ---- defence -------------------------------------------------------------------------------------------

  get isGuarding(): boolean {
    return this.guardUp && this.definition.guard !== undefined && !this._knockedOut && this.fsm.currentOrNull !== 'Stunned';
  }

  setGuard(up: boolean): void {
    this.guardUp = up && this.definition.guard !== undefined;
    if (this.guardUp) this.guardRecoverLeft = 0;
  }

  get phase(): number {
    return this._phase;
  }

  setStatOverrides(source: string, overrides: Partial<EnemyStats> | null): void {
    if (overrides) this.overrides.set(source, overrides);
    else this.overrides.delete(source);
    this.refreshStats();
  }

  setInvulnerable(seconds: number): void {
    this.invulnerableLeft = Math.max(this.invulnerableLeft, seconds);
  }

  heal(amount: number): number {
    if (this._knockedOut || !(amount > 0)) return 0;
    const before = this._health;
    this._health = Math.min(this.maxHealth, this._health + amount);
    this.marker?.update({ bar: this._health / this.maxHealth });
    return this._health - before;
  }

  stun(seconds?: number): void {
    if (this._knockedOut || this.despawned) return;
    const time = seconds ?? this._stats.stunDuration;
    if (!(time > 0)) return;
    this.stunLeft = Math.max(this.stunLeft, time);
    if (this.fsm.currentOrNull !== 'Stunned') this.setState('Stunned');
    else this.aiPlayStunned();
  }

  knockOut(_sourceId = 'script'): void {
    if (this._knockedOut || this.despawned) return;
    this._health = 0;
    this.goDown(null);
  }

  /** The damage pipeline calls this after the interceptors. Returns true when the hit knocked the enemy out. */
  applyDamage(info: DamageInfo): boolean {
    if (this._knockedOut || this.despawned) return false;
    const ctx = this.host.ctx;
    const applied = Math.min(this._health, info.amount);
    info.amount = applied;
    if (applied <= 0) return false;
    this._health -= applied;
    this.rig.flash(info.isCrit ? CRIT_FLASH : HIT_FLASH, info.isHeavy ? 0.18 : 0.12);
    this.hitStopLeft = Math.max(this.hitStopLeft, info.isHeavy ? 0.1 : 0.05);
    const push = info.knockback * (1 - this._stats.knockbackResistance);
    if (push > 0) this.addImpulse(info.dirX * push, info.dirZ * push, 0.18);
    this.marker?.update({ bar: this._health / this.maxHealth });

    // Whoever hit it has its attention from now on.
    const attacker = info.attacker as Combatant | null;
    if (attacker && attacker.team !== 'enemy' && attacker.alive && typeof attacker.radius === 'number') {
      this.target = attacker;
      this.rememberTarget();
    }
    this.hooks.onDamaged?.(this, info, ctx);

    if (this._health <= 1e-9) {
      this._health = 0;
      this.goDown(info);
      return true;
    }
    // A hit that starts a new phase does not stagger: the phase change (a roar, a new state set by
    // onPhaseChanged) takes over.
    if (this.checkPhase()) return false;

    const armoured = this.attack?.superArmor === true && !info.isHeavy && !info.guardBreak && !(info.stun > 0);
    const stagger = info.stun > 0 ? info.stun : this._stats.flinchDuration;
    if (stagger > 0 && !armoured) this.stun(stagger);
    else if (this.fsm.currentOrNull === 'Patrol' && !this.entering && this.target) this.setState('Chase');
    return false;
  }

  // ---- movement --------------------------------------------------------------------------------------------

  navigateTo(x: number, z: number, speed: number, dt: number): boolean {
    const nav = this.level3d.nav;
    const px = this.position.x;
    const pz = this.position.z;
    this.repathLeft -= dt;
    const moved = Math.hypot(x - this.pathGoal.x, z - this.pathGoal.z);
    if (this.repathLeft <= 0 || moved > 1.2) {
      // Spread the path queries of a crowd over several steps.
      this.repathLeft = this.host.ctx.config.balance.enemyRepathInterval + (this.id % 5) * 0.02;
      this.pathGoal.x = x;
      this.pathGoal.z = z;
      if (nav.segmentWalkable(px, pz, x, z)) {
        this.pathDirect = true;
        this.hasPath = false;
      } else {
        this.pathDirect = false;
        this.hasPath = nav.findPath(px, pz, x, z, this.path) !== null && this.path.points.length > 0;
        this.pathIndex = 0;
      }
    }
    if (this.pathDirect || !this.hasPath) return this.moveTowards(x, z, speed, dt);
    const points = this.path.points;
    const last = points.length - 1;
    while (this.pathIndex < last) {
      const p = points[this.pathIndex] as Vec2;
      if (Math.hypot(p.x - px, p.z - pz) > 0.4) break;
      this.pathIndex++;
    }
    const wp = points[this.pathIndex] as Vec2;
    const arrived = this.moveTowards(wp.x, wp.z, speed, dt);
    return arrived && this.pathIndex >= last;
  }

  moveTowards(x: number, z: number, speed: number, dt: number): boolean {
    const dx = x - this.position.x;
    const dz = z - this.position.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.12 || !(speed > 0)) return d < 0.12;
    let dirX = dx / d;
    let dirZ = dz / d;
    // Separation: lean away from other enemies that are too close.
    const all = this.host.all;
    for (let i = 0; i < all.length; i++) {
      const o = all[i] as EnemyController;
      if (o === this || o._knockedOut || o.despawned) continue;
      const ox = this.position.x - o.position.x;
      const oz = this.position.z - o.position.z;
      const range = this.radius + o.radius + 0.5;
      const od = Math.hypot(ox, oz);
      if (od >= range || od < 1e-4) continue;
      const k = (1 - od / range) * 1.4;
      dirX += (ox / od) * k;
      dirZ += (oz / od) * k;
    }
    const len = Math.hypot(dirX, dirZ);
    if (len > 1e-4) {
      dirX /= len;
      dirZ /= len;
    }
    const step = Math.min(speed * dt, d);
    this.moveX += dirX * step;
    this.moveZ += dirZ * step;
    if (!this.faced) {
      this.facing = approachAngle(this.facing, dirToYaw(dirX, dirZ), this._stats.turnSpeed * dt);
      this.faced = true;
    }
    return false;
  }

  faceTowards(x: number, z: number, dt: number, instant = false): void {
    const dx = x - this.position.x;
    const dz = z - this.position.z;
    if (dx * dx + dz * dz < 1e-6) return;
    const yaw = dirToYaw(dx, dz);
    this.facing = instant ? wrapAngle(yaw) : approachAngle(this.facing, yaw, this._stats.turnSpeed * dt);
    this.faced = true;
  }

  addImpulse(vx: number, vz: number, duration: number): void {
    if (duration > 0) this.impulses.push({ vx, vz, timeLeft: duration });
  }

  /**
   * Standard movement around a target for one step: the type's `steer` hook if it takes over,
   * else approach (melee) or keep the preferred range (ranged); without an attack token and
   * close enough, circle instead of crowding. Used by Chase and by Attack while waiting.
   */
  aiEngage(target: Combatant, dt: number, holdRange: number): void {
    const ctx = this.host.ctx;
    const stats = this._stats;
    const intent = this.intent;
    intent.faceX = undefined;
    intent.faceZ = undefined;
    if (this.hooks.steer?.(this, target, intent, ctx) === true) {
      if (intent.faceX !== undefined && intent.faceZ !== undefined) this.faceTowards(intent.faceX, intent.faceZ, dt);
      if (intent.speed > 0) {
        if (intent.direct) this.moveTowards(intent.x, intent.z, intent.speed, dt);
        else this.navigateTo(intent.x, intent.z, intent.speed, dt);
      }
      return;
    }
    const tx = target.position.x;
    const tz = target.position.z;
    const d = Math.hypot(tx - this.position.x, tz - this.position.z);
    const balance = ctx.config.balance;
    if (stats.preferredRange > 0) {
      // Ranged: close in to the preferred range, give ground when the target gets too near.
      if (d > stats.preferredRange || !this.canSeeTarget) {
        this.navigateTo(tx, tz, stats.chaseSpeed, dt);
      } else if (d < stats.preferredRange * 0.6 && d > 1e-3) {
        this.faceTowards(tx, tz, dt);
        const k = (stats.preferredRange * 0.9) / d;
        this.moveTowards(tx + (this.position.x - tx) * k, tz + (this.position.z - tz) * k, stats.moveSpeed, dt);
      } else {
        this.faceTowards(tx, tz, dt);
      }
      return;
    }
    const tokens = this.host.tokens;
    const waiting = !tokens.holds(this.id) && tokens.available <= 0;
    // In range but with a column or a glass partition in the way is not in range: keep coming
    // round it, down to almost touching, instead of standing still behind the obstacle.
    const reach = this.canReachTarget;
    if (waiting && reach && d <= balance.enemyCircleDistance + 0.8) {
      this.aiCircle(target, balance.enemyCircleDistance, stats.moveSpeed, dt);
    } else if (d > holdRange || (!reach && d > this.radius + target.radius + balance.enemyBlindApproachGap)) {
      this.navigateTo(tx, tz, stats.chaseSpeed, dt);
    } else {
      this.faceTowards(tx, tz, dt);
    }
  }

  /** Strafes around the target at `radius`, facing it. */
  aiCircle(target: Combatant, radius: number, speed: number, dt: number): void {
    const tx = target.position.x;
    const tz = target.position.z;
    const ax = this.position.x - tx;
    const az = this.position.z - tz;
    const angle = Math.atan2(az, ax) + this.circleDir * 0.45;
    this.faceTowards(tx, tz, dt);
    const gx = tx + Math.cos(angle) * radius;
    const gz = tz + Math.sin(angle) * radius;
    const before = this.moveX * this.moveX + this.moveZ * this.moveZ;
    this.moveTowards(gx, gz, speed, dt);
    // Walked into a wall or a corner: go round the other way.
    if (this._speed < 0.15 && before === 0) {
      this.stuckTime += dt;
      if (this.stuckTime > 0.6) {
        this.stuckTime = 0;
        this.circleDir = -this.circleDir;
      }
    } else {
      this.stuckTime = 0;
    }
  }

  /** The walk in through the entry door. Returns true once inside. */
  aiUpdateEntry(dt: number): boolean {
    if (!this.entering) return true;
    const stats = this._stats;
    const speed = this.aggressive ? stats.chaseSpeed : stats.moveSpeed;
    this.entryTime += dt;
    const via = this.entryVia;
    if (via) {
      // Back to the outside of the door first, then in through it.
      if (this.moveTowards(via.x, via.z, speed, dt)) this.entryVia = null;
    } else if (this.moveTowards(this.entryPoint.x, this.entryPoint.z, speed, dt)) {
      this.entering = false;
      return true;
    }
    // Wedged in the doorway (a crowd, a door that never opened): step inside rather than block the wave.
    if (this.entryTime > this.host.ctx.config.balance.enemyEntryTimeout && this.body) {
      this.entryVia = null;
      this.body.x = this.entryPoint.x;
      this.body.z = this.entryPoint.z;
      this.level3d.collision.resolveStatics(this.body);
      this.position.x = this.prevX = this.body.x;
      this.position.z = this.prevZ = this.body.z;
      this.entering = false;
      return true;
    }
    return false;
  }

  /** Makes nearby allies aware of the target (called when a chase begins). */
  aiShout(): void {
    const t = this.target;
    if (!t) return;
    this.host.alertAllies(this, t, this.host.ctx.config.balance.enemyAlertShoutRadius);
  }

  aiPlayStunned(): void {
    const long = this.stunLeft > 0.5;
    this.rig.play(long ? 'stunned' : 'hit', long ? {} : { duration: Math.max(0.2, this.stunLeft), restart: true });
    this.visuals.setStars(long);
  }

  /** The Downed state calls this when the fade has finished. */
  despawn(): void {
    if (this.despawned) return;
    const ctx = this.host.ctx;
    this.cancelAttack();
    this.despawned = true;
    this.hooks.onDespawn?.(this, ctx);
    this.removeMarkers();
    this.visuals.dispose();
    if (this.body) this.level3d.collision.removeBody(this.body);
    this.body = null;
    if (this.customBody) {
      this.customBody.root.removeFromParent();
      this.customBody.dispose();
      this.customBody = null;
    }
    this.rig.dispose();
    this.interceptors.clear();
    for (const key of Object.keys(this.memory)) delete this.memory[key];
    this.host.onDespawned(this);
  }

  // ---- updates ---------------------------------------------------------------------------------------------

  /** One simulation step. */
  update(dt: number): void {
    if (this.despawned) return;
    const ctx = this.host.ctx;
    this.prevX = this.position.x;
    this.prevZ = this.position.z;
    this.prevFacing = this.facing;
    const body = this.body;
    if (body) {
      // Body separation in the level step may have pushed it.
      this.position.x = body.x;
      this.position.z = body.z;
    }
    if (this.hitStopLeft > 0) {
      this.hitStopLeft = Math.max(0, this.hitStopLeft - dt);
      this._speed = 0;
      return;
    }
    if (this.cooldownLeft > 0) this.cooldownLeft = countDown(this.cooldownLeft, dt);
    const cds = this.attackCooldowns;
    for (let i = 0; i < cds.length; i++) if ((cds[i] as number) > 0) cds[i] = countDown(cds[i] as number, dt);
    if (this.invulnerableLeft > 0) this.invulnerableLeft = Math.max(0, this.invulnerableLeft - dt);
    if (this.guardRecoverLeft > 0) {
      this.guardRecoverLeft -= dt;
      if (this.guardRecoverLeft <= 0 && this.definition.guard && !this._knockedOut) this.guardUp = true;
    }
    this.moveX = 0;
    this.moveZ = 0;
    this.faced = false;

    if (!this._knockedOut) {
      if (!this.entering && body) this.returnIfOutside();
      this.refreshWeakPoint();
      this.hooks.onUpdate?.(this, dt, ctx);
      if (this.despawned) return;
      const aura = this.definition.aura;
      if (aura && !this.entering) {
        this.auraLeft -= dt;
        if (this.auraLeft <= 0) {
          this.auraLeft = aura.interval;
          this.pulseAura();
        }
      }
    }
    this.fsm.update(dt);
    if (this.despawned) return;
    this.applyMovement(dt);
  }

  /** Once per rendered frame: interpolated transform, locomotion animation, cues. */
  frameUpdate(visualDt: number, alpha: number): void {
    if (this.despawned) return;
    const root = this.rig.root;
    root.position.x = lerp(this.prevX, this.position.x, alpha);
    root.position.z = lerp(this.prevZ, this.position.z, alpha);
    root.rotation.y = this.prevFacing + wrapAngle(this.facing - this.prevFacing) * alpha;
    const state = this.fsm.currentOrNull;
    if (!this.attack && (state === 'Patrol' || state === 'Alert' || state === 'Chase' || state === 'Attack')) {
      const next = this._speed > 3.2 ? 'run' : this._speed > 0.35 ? 'walk' : 'idle';
      if (next !== this.locomotion || this.rig.current !== next) {
        this.locomotion = next;
        this.rig.play(next);
      }
    } else {
      this.locomotion = '';
    }
    this.rig.setSpeed(this._speed);
    this.rig.update(this.hitStopLeft > 0 ? 0 : visualDt);
    this.customBody?.update?.(this.hitStopLeft > 0 ? 0 : visualDt);
    this.visuals.update(visualDt);
  }

  /** Opacity of the body, 1 = solid (the fade of a tied-up enemy). */
  setOpacity(opacity: number): void {
    this.rig.setOpacity(opacity);
    this.customBody?.setOpacity?.(opacity);
  }

  /** JSON-serialisable description for the debug API. */
  describe(): Record<string, unknown> {
    const r = (v: number): number => Math.round(v * 1000) / 1000;
    return {
      id: this.id,
      type: this.type,
      level: this.level,
      x: r(this.position.x),
      z: r(this.position.z),
      facing: r(this.facing),
      speed: r(this._speed),
      health: r(this._health),
      maxHealth: r(this.maxHealth),
      aiState: this.aiState,
      timeInState: r(this.timeInState),
      knockedOut: this._knockedOut,
      entering: this.entering,
      attack: this.attack?.id ?? null,
      attackPhase: this._attackPhase,
      attackCooldownLeft: r(this.cooldownLeft),
      telegraph: this.visuals.telegraphVisible,
      alertCue: this.visuals.alertVisible,
      hasToken: this.hasAttackToken,
      guarding: this.isGuarding,
      phase: this._phase,
      stunLeft: r(this.stunLeft),
      tiedUp: this.tiedUp,
      distance: Number.isFinite(this.distanceToTarget) ? r(this.distanceToTarget) : -1,
      waveId: this.waveId,
      ownerId: this.ownerId,
    };
  }

  // ---- internals -------------------------------------------------------------------------------------------

  private applyMovement(dt: number): void {
    let mx = this.moveX;
    let mz = this.moveZ;
    const imps = this.impulses;
    for (let i = imps.length - 1; i >= 0; i--) {
      const imp = imps[i] as Impulse;
      const t = Math.min(dt, imp.timeLeft);
      mx += imp.vx * t;
      mz += imp.vz * t;
      imp.timeLeft -= dt;
      if (imp.timeLeft <= 0) imps.splice(i, 1);
    }
    const body = this.body;
    if (!body || !body.enabled) {
      this._speed = 0;
      return;
    }
    if (mx !== 0 || mz !== 0) {
      const res = this.level3d.collision.moveBody(body, mx, mz);
      this._speed = Math.hypot(res.movedX, res.movedZ) / dt;
    } else {
      this._speed = 0;
    }
    this.position.x = body.x;
    this.position.z = body.z;
  }

  private telegraphReach(attack: EnemyAttackDefinition): number {
    if (attack.kind === 'area') return attack.radius ?? attack.range;
    if (attack.kind === 'projectile') return attack.range;
    return (attack.reach ?? attack.range) + (attack.lunge ?? 0);
  }

  /** The standard hit of the active window. */
  private performAttack(attack: EnemyAttackDefinition): void {
    const ctx = this.host.ctx;
    const target = this.target;
    if (attack.kind === 'projectile') {
      const proj = attack.projectile;
      if (!proj) return;
      const shots = Math.max(1, attack.burst ?? 1);
      while (this.shotsFired < shots && this.attackTime >= attack.windup + (this.shotsFired * attack.active) / shots - 1e-9) {
        this.shotsFired++;
        let dirX = Math.sin(this.facing);
        let dirZ = Math.cos(this.facing);
        if (target) {
          const dx = target.position.x - this.position.x;
          const dz = target.position.z - this.position.z;
          const d = Math.hypot(dx, dz);
          // Aim at the target if it is roughly in front; never shoot backwards.
          if (d > 1e-3 && Math.abs(angleDelta(this.facing, dirToYaw(dx, dz))) < 0.6) {
            dirX = dx / d;
            dirZ = dz / d;
          }
        }
        ctx.services.projectiles.fire({
          owner: this,
          team: this.team,
          x: this.position.x + dirX * (this.radius + proj.radius + 0.1),
          z: this.position.z + dirZ * (this.radius + proj.radius + 0.1),
          y: proj.height ?? 1.25,
          dirX,
          dirZ,
          speed: proj.speed,
          radius: proj.radius,
          lifetime: proj.lifetime,
          damage: this.attackDamage * attack.damageScale,
          kind: proj.kind ?? 'projectile',
          stun: attack.stun,
          knockback: attack.knockback,
          color: proj.color,
          sourceId: `${this.type}.${attack.id}`,
          reflectable: proj.reflectable ?? true,
        });
      }
      return;
    }
    if (attack.kind === 'special' || this.attackResolved) return;
    const x = this.position.x;
    const z = this.position.z;
    if (attack.kind === 'area') {
      // Everything hostile inside the radius, each target once per attack.
      const list = ctx.damage.queryTargets(x, z, attack.radius ?? attack.range, this.reached, this.isHostile);
      for (let i = 0; i < list.length; i++) {
        const t = list[i] as DamageTarget;
        if (this.areaHit.includes(t.id)) continue;
        this.areaHit.push(t.id);
        this.landHit(attack, t, 'area');
        if (this.attack !== attack) break;
      }
      list.length = 0;
      return;
    }
    // A swing: the target if it is in the arc, else whoever hostile stands in it (never bank property).
    const reach = attack.reach ?? attack.range;
    const half = ((attack.arc ?? 100) / 2) * DEG;
    let victim: DamageTarget | null = null;
    if (target && target.alive && this.inSwing(target, reach, half)) victim = target;
    else {
      const list = ctx.damage.queryTargets(x, z, reach, this.reached, this.isHostile);
      for (let i = 0; i < list.length && !victim; i++) {
        const t = list[i] as DamageTarget;
        if (t !== target && t.team !== 'neutral' && this.inSwing(t, reach, half)) victim = t;
      }
      list.length = 0;
    }
    if (!victim) return;
    // One hit per attack: connecting, or being dodged through, uses the swing up.
    this.attackResolved = true;
    this.landHit(attack, victim, 'melee');
  }

  /** True when `t` is inside the swing's reach and arc with nothing in the way. */
  private inSwing(t: DamageTarget, reach: number, half: number): boolean {
    const dx = t.position.x - this.position.x;
    const dz = t.position.z - this.position.z;
    const d = Math.hypot(dx, dz);
    if (d - t.radius > reach) return false;
    if (d > t.radius) {
      const off = Math.abs(angleDelta(this.facing, dirToYaw(dx, dz)));
      if (off - Math.asin(Math.min(1, t.radius / d)) > half) return false;
    }
    return this.level3d.collision.meleeClear(this.position.x, this.position.z, t.position.x, t.position.z);
  }

  private landHit(attack: EnemyAttackDefinition, target: DamageTarget, kind: 'melee' | 'area'): void {
    const ctx = this.host.ctx;
    const result = ctx.damage.deal({
      target,
      attacker: this,
      amount: this.attackDamage * attack.damageScale,
      kind,
      knockback: attack.knockback ?? 0,
      stun: attack.stun ?? 0,
      nonLethal: true,
      sourceId: `${this.type}.${attack.id}`,
    });
    if (!result.cancelled) {
      ctx.events.emit('enemyAttackHit', { enemyId: this.id, attackId: attack.id, targetId: target.id, applied: result.applied });
    } else if (result.cancelReason === 'invulnerable') {
      ctx.events.emit('enemyAttackDodged', { enemyId: this.id, attackId: attack.id, targetId: target.id });
    }
  }

  /**
   * An enemy that is in the fight but outside the hall (shoved back out through a doorway) has no
   * path in: it walks to the outside of the nearest entry and comes in through it again.
   */
  private returnIfOutside(): void {
    const level = this.level3d;
    const b = level.def.bounds;
    const x = this.position.x;
    const z = this.position.z;
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) return;
    let best: EnemyEntryDef | null = null;
    let bestD = Infinity;
    for (const entry of level.enemyEntries) {
      const d = Math.hypot(entry.outside.x - x, entry.outside.z - z);
      if (d < bestD) {
        bestD = d;
        best = entry;
      }
    }
    if (!best) return;
    this.cancelAttack();
    this.entryPoint.x = best.x;
    this.entryPoint.z = best.z;
    this.entryVia = { x: best.outside.x, z: best.outside.z };
    this.entryTime = 0;
    this.entering = true;
    if (this.fsm.currentOrNull !== 'Stunned') this.setState('Patrol');
  }

  /** The weak-point marker says when the weak point can be hit: stunned, or the guard is down. */
  private refreshWeakPoint(): void {
    const marker = this.weakMarker;
    if (!marker) return;
    const open = this.stunLeft > 0 || (this.definition.guard !== undefined && !this.guardUp);
    if (open === this.weakOpen) return;
    this.weakOpen = open;
    marker.update({ state: open ? 'open' : 'idle' });
  }

  /** True while another enemy is on its feet on this floor. */
  private hasCompany(): boolean {
    const all = this.host.all;
    for (let i = 0; i < all.length; i++) {
      const other = all[i] as EnemyController;
      if (other !== this && other.alive) return true;
    }
    return false;
  }

  private endAttack(interrupted: boolean): void {
    const attack = this.attack;
    if (!attack) return;
    this.attack = null;
    this._attackPhase = 'none';
    this.attackTime = 0;
    this.host.tokens.release(this.id);
    this.visuals.setTelegraph(null);
    this.hooks.onAttackPhase?.(this, attack, 'none', interrupted, this.host.ctx);
  }

  private allowedAttacks(): readonly string[] | null {
    const phases = this.definition.phases;
    if (!phases) return null;
    return phases[this._phase]?.attacks ?? null;
  }

  private refreshStats(): void {
    const def = this.definition;
    const stats = this._stats;
    Object.assign(stats, def.stats);
    const phases = def.phases;
    if (phases) for (let i = 0; i <= this._phase && i < phases.length; i++) Object.assign(stats, phases[i]?.stats);
    for (const o of this.overrides.values()) Object.assign(stats, o);
  }

  /** Moves to the phase the current health belongs to. Returns true when the phase changed. */
  private checkPhase(): boolean {
    const phases = this.definition.phases;
    if (!phases) return false;
    const ctx = this.host.ctx;
    const ratio = this._health / this.maxHealth;
    let changed = false;
    while (this._phase + 1 < phases.length) {
      const next = phases[this._phase + 1];
      if (!next || ratio > next.healthBelow) break;
      this._phase++;
      changed = true;
      this.refreshStats();
      // The attack in progress may not exist in the new phase.
      this.cancelAttack();
      if (next.invulnerable) this.setInvulnerable(next.invulnerable);
      if (next.reinforcements) ctx.services.waves.requestReinforcements(next.reinforcements, this.id);
      ctx.events.emit('enemyPhaseChanged', { enemyId: this.id, enemyType: this.type, phase: this._phase, phaseId: next.id });
      this.hooks.onPhaseChanged?.(this, next, this._phase, ctx);
    }
    if (changed && this.fsm.currentOrNull === 'Patrol' && !this.entering && this.target) this.setState('Chase');
    return changed;
  }

  private pulseAura(): void {
    const aura = this.definition.aura;
    if (!aura) return;
    const list = this.allies;
    list.length = 0;
    const all = this.host.all;
    for (let i = 0; i < all.length; i++) {
      const o = all[i] as EnemyController;
      if (o === this || !o.alive || o.entering) continue;
      if (Math.hypot(o.position.x - this.position.x, o.position.z - this.position.z) <= aura.radius) list.push(o);
    }
    aura.apply(this, list, this.host.ctx);
    list.length = 0;
  }

  private goDown(info: DamageInfo | null): void {
    const ctx = this.host.ctx;
    this._knockedOut = true;
    this.cancelAttack();
    this.stunLeft = 0;
    this.downedTime = 0;
    this.removeMarkers();
    if (this.body) {
      // The body on the floor is no obstacle.
      this.body.enabled = false;
    }
    this.faceFreeFloor();
    this.fsm.transition('Downed');
    ctx.services.audio.play('enemy.down', { position: { x: this.position.x, y: 0.4, z: this.position.z } });
    this.hooks.onDefeated?.(this, info, ctx);
    this.host.onDowned(this);
  }

  /**
   * A knocked-out body falls backwards and needs BODY_LENGTH of floor behind it. When a wall or a
   * counter is there, it turns to the side with the most room so it does not end up inside furniture.
   */
  private faceFreeFloor(): void {
    const world = this.level3d.collision;
    const x = this.position.x;
    const z = this.position.z;
    let bestYaw = this.facing;
    let bestFree = -1;
    for (const turn of FALL_TURNS) {
      const yaw = wrapAngle(this.facing + turn);
      const dirX = -Math.sin(yaw);
      const dirZ = -Math.cos(yaw);
      const free = world.raycast(x, z, dirX, dirZ, BODY_LENGTH, CollisionLayer.Move, this.fallHit, 0.2) ? this.fallHit.distance : BODY_LENGTH;
      // The first direction with the whole length free wins; otherwise the longest.
      if (free > bestFree + 1e-6) {
        bestFree = free;
        bestYaw = yaw;
      }
      if (free >= BODY_LENGTH) break;
    }
    this.facing = bestYaw;
    this.prevFacing = bestYaw;
  }

  private installInterceptors(): void {
    const ctx = this.host.ctx;
    this.interceptors.add({
      id: 'enemy-invulnerable',
      priority: 100,
      intercept: (info) => {
        if (this.invulnerableLeft > 0) info.cancel('invulnerable');
      },
    });
    if (this.hooks.interceptDamage) {
      this.interceptors.add({
        id: 'enemy-hooks',
        priority: 70,
        intercept: (info) => this.hooks.interceptDamage?.(this, info, ctx),
      });
    }
    if (this.definition.guard || this.definition.weakPoint) {
      this.interceptors.add({ id: 'enemy-guard', priority: 60, intercept: (info) => this.interceptGuard(info) });
    }
  }

  /** Frontal guard (blocked unless broken by a guard-breaking hit) and the weak point behind it. */
  private interceptGuard(info: DamageInfo): void {
    if (info.cancelled || info.hasTag('unblockable')) return;
    const def = this.definition;
    const ctx = this.host.ctx;
    const directional = info.dirX !== 0 || info.dirZ !== 0;
    // The hit travels attacker -> target, so the attacker stands in the opposite direction.
    const off = directional ? Math.abs(angleDelta(this.facing, dirToYaw(-info.dirX, -info.dirZ))) : Math.PI;
    const stunned = this.fsm.currentOrNull === 'Stunned';
    const guard = def.guard;
    if (guard && this.guardUp && !stunned && directional && off <= (guard.arc / 2) * DEG) {
      if (info.guardBreak && guard.brokenByHeavy) {
        this.guardUp = false;
        this.guardRecoverLeft = guard.breakStun + (guard.recoverTime ?? 2);
        info.stun = Math.max(info.stun, guard.breakStun);
        this.hooks.onGuard?.(this, info, true, ctx);
      } else {
        const chip = guard.chip ?? 0;
        if (chip > 0) {
          info.scale(chip);
          info.stun = 0;
          info.knockback *= 0.3;
        } else {
          info.cancel('guard');
        }
        this.rig.flash(0x9fd8ff, 0.1);
        this.hooks.onGuard?.(this, info, false, ctx);
        return;
      }
    }
    const weak = def.weakPoint;
    if (weak && (stunned || (directional && off > ((weak.frontArc ?? 200) / 2) * DEG))) {
      info.scale(weak.damageMultiplier);
      info.weakPoint = true;
    }
  }

  private addMarkers(): void {
    const ctx = this.host.ctx;
    const def = this.definition;
    this.marker = ctx.services.arMarkers.add({
      kind: 'enemy',
      entityId: this.id,
      anchor: this.rig.root,
      offsetY: this._stats.height + 0.12,
      arOnly: true,
      label: ctx.loc.t(def.nameKey),
      level: this.level,
      bar: 1,
      maxDistance: 40,
    });
    if (def.weakPoint) {
      this.weakMarker = ctx.services.arMarkers.add({
        kind: 'weakPoint',
        entityId: this.id,
        state: 'idle',
        anchor: this.rig.joints[def.weakPoint.joint],
        arOnly: true,
        minimap: false,
        maxDistance: 14,
      });
    }
  }

  /** Writes the marker's name again in the current language. */
  refreshMarkerLabel(): void {
    this.marker?.update({ label: this.host.ctx.loc.t(this.definition.nameKey) });
  }

  private removeMarkers(): void {
    this.marker?.remove();
    this.weakMarker?.remove();
    this.marker = null;
    this.weakMarker = null;
  }
}
