import type { EventBus } from './EventBus';
import type { Disposer, Vec2 } from './types';

/**
 * The single damage pipeline. Everything that hurts anything goes through DamageSystem.deal():
 *
 *   request -> DamageInfo -> interceptors (highest priority first) -> target.applyDamage() -> events
 *
 * Interceptors come from two places and run as one chain ordered by priority:
 *   - the receiver's own list (`IDamageable.damageInterceptors`): dash invulnerability, an energy
 *     shield, an enemy's frontal guard;
 *   - the global list (`ctx.damage.addInterceptor`): rules that concern many targets at once.
 * An interceptor may reduce the hit (`info.amount`, `info.scale()`), soak part of it up
 * (`info.absorb()`), send it back (`info.reflect()`), change knock-back / stun, or cancel it
 * (`info.cancel(reason)`).
 *
 * All damage in this game is non-lethal: a target at 0 health is knocked out.
 */
export type Team = 'player' | 'enemy' | 'ally' | 'neutral';

/**
 * What kind of hit it is. 'melee' = light briefcase hits and enemy swings, 'heavy' = the smash
 * that breaks guards, 'taser' / 'pulse' = gadgets, 'projectile' = anything fired, 'area' = blasts
 * and slams, 'trap' / 'environment' = the level, 'script' = debug and story.
 */
export type DamageKind = 'melee' | 'heavy' | 'taser' | 'pulse' | 'projectile' | 'area' | 'trap' | 'environment' | 'script';

/** Anything that can receive damage. */
export interface IDamageable {
  readonly id: number;
  readonly team: Team;
  readonly alive: boolean;
  /** Live position on the floor plane. */
  readonly position: Readonly<Vec2>;
  /**
   * Interceptors owned by this receiver; they only ever see hits aimed at it. Use a
   * DamageInterceptorList (kept sorted, add() returns a disposer).
   */
  readonly damageInterceptors?: readonly DamageInterceptor[];
  /**
   * Applies damage that already passed the interceptors (reduce health, react, knock back).
   * Returns true when this hit defeated (knocked out) the target.
   */
  applyDamage(info: DamageInfo): boolean;
}
/** Older name of IDamageable; both are the same contract. */
export type Damageable = IDamageable;

/**
 * A damageable that combat geometry can find: the hero, enemies, colleagues, breakable props.
 * Register it with ctx.damage.registerTarget(); swings, shots and blasts then reach it without
 * knowing what it is. Every Combatant already has this shape.
 */
export interface DamageTarget extends IDamageable {
  /** Radius of its footprint on the floor plane, metres (hit tests treat it as a circle). */
  readonly radius: number;
  /** Height in metres (where hit effects appear). Default 1.6. */
  readonly height?: number;
}

/**
 * Who may hurt whom. Same team: never. 'ally' stands with 'player'. 'neutral' (bank property,
 * traps) can be hit by anyone and hits anyone.
 */
export function teamsHostile(attacker: Team, target: Team): boolean {
  if (attacker === target) return false;
  if (attacker === 'neutral' || target === 'neutral') return true;
  const a = attacker === 'ally' ? 'player' : attacker;
  const t = target === 'ally' ? 'player' : target;
  return a !== t;
}

export interface DamageRequest {
  target: IDamageable;
  amount: number;
  kind: DamageKind;
  /** Who caused it (the source); null for the environment. */
  attacker?: IDamageable | null;
  /** Hit direction on the floor plane (attacker -> target). Derived from positions when omitted. */
  dirX?: number;
  dirZ?: number;
  /** Knock-back impulse in m/s. */
  knockback?: number;
  /** Seconds of stun applied to the target. */
  stun?: number;
  isCrit?: boolean;
  isHeavy?: boolean;
  /** Heavy attacks break a frontal guard. */
  guardBreak?: boolean;
  /** When true the hit knocks the target down. */
  knockdown?: boolean;
  /** Default true: the target is knocked out at 0 health, never killed. */
  nonLethal?: boolean;
  /** Free-form labels, e.g. 'gadget', 'reflected', 'unblockable'. */
  tags?: readonly string[];
  /** Id of the attack / gadget / trap that produced the hit. */
  sourceId?: string;
}

export interface DamageInfo {
  readonly target: IDamageable;
  /** The source of the hit; null for the environment. */
  readonly attacker: IDamageable | null;
  readonly kind: DamageKind;
  /** Amount as requested, before interceptors. */
  readonly baseAmount: number;
  /** Current amount; interceptors may change it. */
  amount: number;
  /** Unit direction of the hit on the floor plane (attacker -> target); 0,0 when unknown. */
  dirX: number;
  dirZ: number;
  knockback: number;
  stun: number;
  isCrit: boolean;
  isHeavy: boolean;
  guardBreak: boolean;
  knockdown: boolean;
  readonly nonLethal: boolean;
  /** Set by the receiver when the hit reached a weak point (for VFX and score). */
  weakPoint: boolean;
  readonly tags: readonly string[];
  readonly sourceId: string;
  /** True once an interceptor cancelled the hit. Later interceptors still run and can inspect it. */
  cancelled: boolean;
  /** Why it was cancelled: 'invulnerable' | 'shield' | 'guard' | 'absorbed' | 'reflected' | custom. */
  cancelReason: string | null;
  /** Amount soaked up by shields so far. */
  absorbed: number;
  /** Set by reflect(). */
  reflected: boolean;
  /** Amount sent back by reflect(). */
  reflectedAmount: number;
  /** Cancels the hit: no damage, knock-back or stun is applied. */
  cancel(reason: string): void;
  /** Multiplies the amount (armour, vulnerability). */
  scale(factor: number): void;
  /**
   * Soaks up to `capacity` of the hit. Returns how much was taken; when nothing is left the hit
   * is cancelled with `reason` (default 'absorbed').
   */
  absorb(capacity: number, reason?: string): number;
  /**
   * Sends the hit back: this hit is cancelled with reason 'reflected' and `fraction` of its
   * amount is returned. Melee-type hits are dealt to the attacker by the pipeline (tagged
   * 'reflected', they cannot be reflected again); projectiles (kind 'projectile' or tag
   * 'projectile') turn round in the projectile system.
   */
  reflect(fraction?: number): void;
  hasTag(tag: string): boolean;
}

export interface DamageResult {
  /** Health actually removed. */
  readonly applied: number;
  readonly cancelled: boolean;
  readonly cancelReason: string | null;
  /** True when this hit knocked the target out. */
  readonly defeated: boolean;
  readonly info: DamageInfo;
}

export interface DamageInterceptor {
  readonly id: string;
  /** Higher runs first. Convention: 100 invulnerability, 80 shields, 60 guards, 20 scaling. Default 0. */
  readonly priority?: number;
  intercept(info: DamageInfo): void;
}

/** An ordered interceptor list (highest priority first). Receivers expose one as `damageInterceptors`. */
export class DamageInterceptorList {
  private list: DamageInterceptor[] = [];

  get items(): readonly DamageInterceptor[] {
    return this.list;
  }

  /** Adds an interceptor (replacing one with the same id). Returns a disposer. */
  add(interceptor: DamageInterceptor): Disposer {
    this.remove(interceptor.id);
    const next = this.list.slice();
    next.push(interceptor);
    next.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    // A new array every time, so a chain that is being walked right now is never disturbed.
    this.list = next;
    return () => this.remove(interceptor.id);
  }

  remove(id: string): void {
    if (this.list.some((x) => x.id === id)) this.list = this.list.filter((x) => x.id !== id);
  }

  clear(): void {
    this.list = [];
  }
}

const REFLECTED_TAG = 'reflected';
/** Every hit of a flying projectile carries this tag, whatever its damage kind. */
const PROJECTILE_TAG = 'projectile';

class DamageInfoImpl implements DamageInfo {
  amount: number;
  dirX: number;
  dirZ: number;
  knockback: number;
  stun: number;
  isCrit: boolean;
  isHeavy: boolean;
  guardBreak: boolean;
  knockdown: boolean;
  weakPoint = false;
  cancelled = false;
  cancelReason: string | null = null;
  absorbed = 0;
  reflected = false;
  reflectedAmount = 0;
  readonly target: IDamageable;
  readonly attacker: IDamageable | null;
  readonly kind: DamageKind;
  readonly baseAmount: number;
  readonly nonLethal: boolean;
  readonly tags: readonly string[];
  readonly sourceId: string;

  constructor(req: DamageRequest) {
    this.target = req.target;
    this.attacker = req.attacker ?? null;
    this.kind = req.kind;
    this.baseAmount = req.amount;
    this.amount = req.amount;
    let dx = req.dirX;
    let dz = req.dirZ;
    if (dx === undefined || dz === undefined) {
      if (this.attacker) {
        dx = this.target.position.x - this.attacker.position.x;
        dz = this.target.position.z - this.attacker.position.z;
      } else {
        dx = 0;
        dz = 0;
      }
    }
    const len = Math.hypot(dx, dz);
    this.dirX = len > 1e-6 ? dx / len : 0;
    this.dirZ = len > 1e-6 ? dz / len : 0;
    this.knockback = req.knockback ?? 0;
    this.stun = req.stun ?? 0;
    this.isCrit = req.isCrit ?? false;
    this.isHeavy = req.isHeavy ?? req.kind === 'heavy';
    this.guardBreak = req.guardBreak ?? false;
    this.knockdown = req.knockdown ?? false;
    this.nonLethal = req.nonLethal ?? true;
    this.tags = req.tags ?? [];
    this.sourceId = req.sourceId ?? '';
  }

  cancel(reason: string): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.cancelReason = reason;
  }

  scale(factor: number): void {
    this.amount = Math.max(0, this.amount * factor);
  }

  absorb(capacity: number, reason = 'absorbed'): number {
    if (this.cancelled || !(capacity > 0) || !(this.amount > 0)) return 0;
    const taken = Math.min(capacity, this.amount);
    this.amount -= taken;
    this.absorbed += taken;
    if (this.amount <= 1e-9) {
      this.amount = 0;
      this.cancel(reason);
    }
    return taken;
  }

  reflect(fraction = 1): void {
    if (this.cancelled || this.hasTag(REFLECTED_TAG)) return;
    this.reflected = true;
    this.reflectedAmount = Math.max(0, this.amount * fraction);
    this.cancel(REFLECTED_TAG);
  }

  hasTag(tag: string): boolean {
    return this.tags.includes(tag);
  }
}

export class DamageSystem {
  private readonly global = new DamageInterceptorList();
  private readonly targetList: DamageTarget[] = [];

  constructor(private readonly events: EventBus) {}

  // ---- targets -----------------------------------------------------------------------------------

  /**
   * Makes a damageable reachable by combat geometry (the hero's swings, projectiles, area
   * attacks). The hero and every enemy register themselves; colleagues and breakable props do the
   * same from their own modules. Returns a disposer; registering twice is harmless.
   */
  registerTarget(target: DamageTarget): Disposer {
    if (!this.targetList.includes(target)) this.targetList.push(target);
    return () => this.unregisterTarget(target);
  }

  unregisterTarget(target: DamageTarget): void {
    const i = this.targetList.indexOf(target);
    if (i >= 0) this.targetList.splice(i, 1);
  }

  /** Every registered target, in registration order (stable, so hit tests stay deterministic). */
  get targets(): readonly DamageTarget[] {
    return this.targetList;
  }

  /**
   * Living targets whose footprint touches the circle (x, z, radius), appended to `out` (which is
   * cleared first). `filter` narrows it down, e.g. `(t) => teamsHostile('player', t.team)`.
   */
  queryTargets(x: number, z: number, radius: number, out: DamageTarget[], filter?: (target: DamageTarget) => boolean): DamageTarget[] {
    out.length = 0;
    const list = this.targetList;
    for (let i = 0; i < list.length; i++) {
      const t = list[i] as DamageTarget;
      if (!t.alive) continue;
      const dx = t.position.x - x;
      const dz = t.position.z - z;
      const reach = radius + t.radius;
      if (dx * dx + dz * dz > reach * reach) continue;
      if (filter && !filter(t)) continue;
      out.push(t);
    }
    return out;
  }

  // ---- pipeline ----------------------------------------------------------------------------------

  /** Adds a global interceptor (replacing one with the same id). Returns a disposer. */
  addInterceptor(interceptor: DamageInterceptor): Disposer {
    return this.global.add(interceptor);
  }

  removeInterceptor(id: string): void {
    this.global.remove(id);
  }

  /** Runs the pipeline. Dead targets are ignored (cancelled with reason 'dead'). */
  deal(request: DamageRequest): DamageResult {
    const info = new DamageInfoImpl(request);
    if (!info.target.alive) info.cancel('dead');
    else this.runInterceptors(info);
    if (info.amount < 0) info.amount = 0;
    if (info.cancelled) {
      const result: DamageResult = { applied: 0, cancelled: true, cancelReason: info.cancelReason, defeated: false, info };
      if (info.cancelReason !== 'dead') this.events.emit('damageBlocked', result);
      this.returnReflected(info);
      return result;
    }
    const defeated = info.target.applyDamage(info);
    const result: DamageResult = { applied: info.amount, cancelled: false, cancelReason: null, defeated, info };
    this.events.emit('damageDealt', result);
    return result;
  }

  private runInterceptors(info: DamageInfoImpl): void {
    const global = this.global.items;
    const own = info.target.damageInterceptors;
    // Two sorted lists walked as one chain; on equal priority the global interceptor goes first.
    let g = 0;
    let o = 0;
    const ownCount = own ? own.length : 0;
    while (g < global.length || o < ownCount) {
      const a = global[g];
      const b = own ? own[o] : undefined;
      let next: DamageInterceptor;
      if (a && (!b || (a.priority ?? 0) >= (b.priority ?? 0))) {
        next = a;
        g++;
      } else {
        next = b as DamageInterceptor;
        o++;
      }
      try {
        next.intercept(info);
      } catch (error) {
        console.error(`[Damage] interceptor "${next.id}" threw`, error);
      }
    }
  }

  /** A reflected melee-type hit comes back to whoever threw it. Projectiles turn round by themselves. */
  private returnReflected(info: DamageInfoImpl): void {
    if (!info.reflected || !(info.reflectedAmount > 0) || info.kind === 'projectile' || info.hasTag(PROJECTILE_TAG)) return;
    const attacker = info.attacker;
    if (!attacker || !attacker.alive) return;
    this.deal({
      target: attacker,
      attacker: info.target,
      amount: info.reflectedAmount,
      kind: info.kind,
      dirX: -info.dirX,
      dirZ: -info.dirZ,
      knockback: info.knockback,
      stun: info.stun,
      isCrit: info.isCrit,
      nonLethal: info.nonLethal,
      tags: [...info.tags, REFLECTED_TAG],
      sourceId: info.sourceId,
    });
  }
}
