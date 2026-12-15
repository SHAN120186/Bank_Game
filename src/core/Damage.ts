import type { EventBus } from './EventBus';
import type { Disposer, Vec2 } from './types';

/**
 * The single damage pipeline. Everything that hurts anything goes through DamageSystem.deal():
 *
 *   request -> DamageInfo -> interceptors (highest priority first) -> target.applyDamage() -> events
 *
 * Interceptors implement shields, invulnerability frames, guards, damage scaling, reflection.
 * They may change `amount`, `knockback`, `stun`, or call `cancel(reason)`.
 * All damage in this game is non-lethal: a target at 0 health is knocked out.
 */
export type Team = 'player' | 'enemy' | 'ally' | 'neutral';
export type DamageKind = 'melee' | 'projectile' | 'area' | 'trap' | 'environment' | 'script';

/** Anything that can receive damage. */
export interface Damageable {
  readonly id: number;
  readonly team: Team;
  readonly alive: boolean;
  /** Live position on the floor plane. */
  readonly position: Readonly<Vec2>;
  /**
   * Applies damage that already passed the interceptors (reduce health, react, knock back).
   * Returns true when this hit defeated (knocked out) the target.
   */
  applyDamage(info: DamageInfo): boolean;
}

export interface DamageRequest {
  target: Damageable;
  amount: number;
  kind: DamageKind;
  /** Who caused it; null for the environment. */
  attacker?: Damageable | null;
  /** Hit direction on the floor plane (attacker -> target). Derived from positions when omitted. */
  dirX?: number;
  dirZ?: number;
  /** Knock-back impulse in m/s. */
  knockback?: number;
  /** Seconds of stun applied to the target. */
  stun?: number;
  isCrit?: boolean;
  isHeavy?: boolean;
  /** Heavy attacks and hits from behind break a frontal guard. */
  guardBreak?: boolean;
  /** When true the hit knocks the target down. */
  knockdown?: boolean;
  /** Free-form labels, e.g. 'taser', 'pulse', 'reflected'. */
  tags?: readonly string[];
  /** Id of the attack / gadget / trap that produced the hit. */
  sourceId?: string;
}

export interface DamageInfo {
  readonly target: Damageable;
  readonly attacker: Damageable | null;
  readonly kind: DamageKind;
  /** Amount as requested, before interceptors. */
  readonly baseAmount: number;
  /** Current amount; interceptors may change it. */
  amount: number;
  dirX: number;
  dirZ: number;
  knockback: number;
  stun: number;
  isCrit: boolean;
  isHeavy: boolean;
  guardBreak: boolean;
  knockdown: boolean;
  readonly tags: readonly string[];
  readonly sourceId: string;
  /** True once an interceptor cancelled the hit. Later interceptors still run and can inspect it. */
  cancelled: boolean;
  /** Why it was cancelled: 'invulnerable' | 'shield' | 'guard' | custom. */
  cancelReason: string | null;
  /** Amount soaked up by shields (informational, for VFX). */
  absorbed: number;
  /** Set by a reflecting interceptor (the shield sends projectiles back). */
  reflected: boolean;
  /** Cancels the hit: no damage, knock-back or stun is applied. */
  cancel(reason: string): void;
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
  cancelled = false;
  cancelReason: string | null = null;
  absorbed = 0;
  reflected = false;
  readonly target: Damageable;
  readonly attacker: Damageable | null;
  readonly kind: DamageKind;
  readonly baseAmount: number;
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
    this.isHeavy = req.isHeavy ?? false;
    this.guardBreak = req.guardBreak ?? false;
    this.knockdown = req.knockdown ?? false;
    this.tags = req.tags ?? [];
    this.sourceId = req.sourceId ?? '';
  }

  cancel(reason: string): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.cancelReason = reason;
  }

  hasTag(tag: string): boolean {
    return this.tags.includes(tag);
  }
}

export class DamageSystem {
  private interceptors: DamageInterceptor[] = [];

  constructor(private readonly events: EventBus) {}

  /** Adds an interceptor (replacing one with the same id). Returns a disposer. */
  addInterceptor(interceptor: DamageInterceptor): Disposer {
    this.removeInterceptor(interceptor.id);
    this.interceptors.push(interceptor);
    this.interceptors.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    return () => this.removeInterceptor(interceptor.id);
  }

  removeInterceptor(id: string): void {
    const i = this.interceptors.findIndex((x) => x.id === id);
    if (i >= 0) this.interceptors.splice(i, 1);
  }

  /** Runs the pipeline. Dead targets are ignored (cancelled with reason 'dead'). */
  deal(request: DamageRequest): DamageResult {
    const info = new DamageInfoImpl(request);
    if (!info.target.alive) info.cancel('dead');
    else {
      for (const interceptor of this.interceptors.slice()) {
        try {
          interceptor.intercept(info);
        } catch (error) {
          console.error(`[Damage] interceptor "${interceptor.id}" threw`, error);
        }
      }
    }
    if (info.amount < 0) info.amount = 0;
    if (info.cancelled) {
      const result: DamageResult = { applied: 0, cancelled: true, cancelReason: info.cancelReason, defeated: false, info };
      if (info.cancelReason !== 'dead') this.events.emit('damageBlocked', result);
      return result;
    }
    const defeated = info.target.applyDamage(info);
    const result: DamageResult = { applied: info.amount, cancelled: false, cancelReason: null, defeated, info };
    this.events.emit('damageDealt', result);
    return result;
  }
}
