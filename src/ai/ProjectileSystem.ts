import * as THREE from 'three';
import type { Combatant, IProjectileSystem, ProjectileSpec, ProjectileState } from '../core/contracts';
import { teamsHostile, type DamageKind, type DamageTarget, type Team } from '../core/Damage';
import type { GameContext } from '../core/GameContext';
import { SystemOrder, type GameSystem } from '../core/Systems';
import { angleDelta, dirToYaw, lerp } from '../core/types';
import { CollisionLayer, createRayHit } from '../level/CollisionWorld';

const DEG = Math.PI / 180;
/** Spin of the bolt about its flight axis, radians per second (visual only). */
const PROJECTILE_SPIN = 15;

class Projectile implements ProjectileState {
  id = 0;
  active = false;
  x = 0;
  z = 0;
  y = 1.25;
  prevX = 0;
  prevZ = 0;
  dirX = 0;
  dirZ = 1;
  speed = 0;
  radius = 0.15;
  timeLeft = 0;
  lifetime = 0;
  damage = 0;
  kind: DamageKind = 'projectile';
  stun = 0;
  knockback = 0;
  team: Team = 'enemy';
  owner: DamageTarget | null = null;
  reflected = false;
  reflectable = true;
  sourceId = '';
  tags: readonly string[] = [];
  /** A target the shot already passed through (it was invulnerable): not tested again. */
  passedId = -1;
  readonly root = new THREE.Group();
  readonly coreMaterial: THREE.MeshBasicMaterial;
  readonly core: THREE.Mesh;
  readonly halo: THREE.Mesh;
  readonly blob: THREE.Mesh;

  constructor(kit: ProjectileKit) {
    this.coreMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.core = new THREE.Mesh(kit.core, this.coreMaterial);
    this.halo = new THREE.Mesh(kit.halo, kit.haloMaterial);
    this.blob = new THREE.Mesh(kit.blob, kit.blobMaterial);
    this.root.add(this.core, this.halo, this.blob);
    this.root.visible = false;
    this.root.name = 'projectile';
  }
}

/** Shared geometry and materials of every shot. */
class ProjectileKit {
  /** Unit-radius shapes, scaled per shot. The core is an elongated diamond so it reads as a bolt, not a ball. */
  readonly core = new THREE.OctahedronGeometry(1, 1);
  readonly halo = new THREE.SphereGeometry(1, 12, 8);
  readonly blob = new THREE.CircleGeometry(1, 16);
  readonly haloMaterial = new THREE.MeshBasicMaterial({
    color: 0xfff4d6,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  readonly blobMaterial = new THREE.MeshBasicMaterial({
    color: 0x1a0f08,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  constructor() {
    this.blob.rotateX(-Math.PI / 2);
  }

  dispose(): void {
    this.core.dispose();
    this.halo.dispose();
    this.blob.dispose();
    this.haloMaterial.dispose();
    this.blobMaterial.dispose();
  }
}

/**
 * Pooled projectiles: straight, slow and visible (a bright bolt with a halo and a dark spot on
 * the floor under it), and reflectable.
 *
 * - Walls stop them (CollisionLayer.Projectile, so they pass over counters and are stopped by glass).
 * - They hit the first character of another team they touch, through ctx.damage.deal().
 * - Reflection: an interceptor on the receiver calls info.reflect() (a shield), or somebody calls
 *   reflectArc() (the hero's briefcase swing does). The shot changes sides and flies back at
 *   whoever fired it.
 * - A hit cancelled as 'invulnerable' (a dash) lets the shot fly on.
 *
 * Deterministic: fixed-step motion only; nothing is allocated per shot.
 */
export class ProjectileSystem implements IProjectileSystem, GameSystem {
  readonly id = 'projectiles';
  readonly order = SystemOrder.Projectiles;
  private readonly kit = new ProjectileKit();
  private readonly pool: Projectile[] = [];
  private readonly activeList: Projectile[] = [];
  private readonly hit = createRayHit();
  private readonly fxPos = { x: 0, y: 0, z: 0 };
  private nextId = 1;
  private count = 0;

  constructor(
    private readonly ctx: GameContext,
    readonly capacity = 48,
  ) {}

  // ---- IProjectileSystem -------------------------------------------------------------------------

  get activeCount(): number {
    return this.count;
  }

  fire(spec: ProjectileSpec): number | null {
    const ctx = this.ctx;
    if (!ctx.level) return null;
    const len = Math.hypot(spec.dirX, spec.dirZ);
    if (len < 1e-6 || !(spec.speed > 0) || !(spec.lifetime > 0)) return null;
    const p = this.acquire();
    if (!p) return null;
    p.id = this.nextId++;
    p.active = true;
    p.x = p.prevX = spec.x;
    p.z = p.prevZ = spec.z;
    p.y = spec.y ?? 1.25;
    p.dirX = spec.dirX / len;
    p.dirZ = spec.dirZ / len;
    p.speed = spec.speed;
    p.radius = spec.radius;
    p.timeLeft = p.lifetime = spec.lifetime;
    p.damage = spec.damage;
    p.kind = spec.kind ?? 'projectile';
    p.stun = spec.stun ?? 0;
    p.knockback = spec.knockback ?? 0;
    p.team = spec.team;
    p.owner = spec.owner;
    p.reflected = false;
    p.reflectable = spec.reflectable ?? true;
    p.sourceId = spec.sourceId ?? 'projectile';
    p.tags = spec.tags && spec.tags.length > 0 ? [...spec.tags, 'projectile'] : PROJECTILE_TAGS;
    p.passedId = -1;
    this.count++;

    p.coreMaterial.color.setHex(spec.color ?? 0xffb347);
    const r = p.radius;
    p.core.scale.set(r * 0.8, r * 0.8, r * 1.9);
    p.halo.scale.setScalar(r * 2.1);
    p.blob.scale.setScalar(r * 1.6);
    p.blob.position.y = 0.03 - p.y;
    p.root.position.set(p.x, p.y, p.z);
    p.root.rotation.y = dirToYaw(p.dirX, p.dirZ);
    p.root.visible = true;
    ctx.scene.add(p.root);
    ctx.services.audio.play('projectile.fire', { position: p.root.position });
    ctx.events.emit('projectileFired', { projectileId: p.id, ownerId: p.owner?.id ?? null, sourceId: p.sourceId });
    return p.id;
  }

  list(): readonly ProjectileState[] {
    const out = this.activeList;
    out.length = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i] as Projectile;
      if (p.active) out.push(p);
    }
    return out;
  }

  reflectArc(x: number, z: number, facing: number, range: number, arcDeg: number, newOwner: Combatant): number {
    if (this.count === 0) return 0;
    const half = (arcDeg / 2) * DEG;
    let n = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i] as Projectile;
      if (!p.active || !p.reflectable || p.team === newOwner.team) continue;
      const dx = p.x - x;
      const dz = p.z - z;
      const d = Math.hypot(dx, dz);
      if (d - p.radius > range) continue;
      if (d > p.radius && Math.abs(angleDelta(facing, dirToYaw(dx, dz))) - Math.asin(Math.min(1, p.radius / d)) > half) continue;
      this.reflect(p, newOwner);
      n++;
    }
    return n;
  }

  clear(): void {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i] as Projectile;
      if (p.active) this.release(p);
    }
    this.count = 0;
  }

  // ---- GameSystem ------------------------------------------------------------------------------------

  fixedUpdate(dt: number): void {
    if (this.count === 0) return;
    const ctx = this.ctx;
    const world = ctx.level?.collision;
    if (!world) {
      this.clear();
      return;
    }
    const hit = this.hit;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i] as Projectile;
      if (!p.active) continue;
      p.prevX = p.x;
      p.prevZ = p.z;
      p.timeLeft -= dt;
      if (p.timeLeft <= 0) {
        this.fizzle(p, null);
        continue;
      }
      let step = p.speed * dt;
      let stopped = false;
      if (world.raycast(p.x, p.z, p.dirX, p.dirZ, step, CollisionLayer.Projectile, hit, p.radius * 0.5)) {
        step = hit.distance;
        stopped = true;
      }
      // The first living target of a hostile team along this step (hero, enemies, colleagues,
      // breakable props: everything registered with ctx.damage.registerTarget).
      let victim: DamageTarget | null = null;
      let best = Infinity;
      const targets = ctx.damage.targets;
      for (let j = 0; j < targets.length; j++) {
        const t = targets[j] as DamageTarget;
        if (!t.alive || t.id === p.passedId || t === p.owner || !teamsHostile(p.team, t.team)) continue;
        const at = this.sweep(p, step, t);
        if (at < best) {
          best = at;
          victim = t;
        }
      }
      if (victim) {
        p.x += p.dirX * best;
        p.z += p.dirZ * best;
        this.strike(p, victim);
        continue;
      }
      p.x += p.dirX * step;
      p.z += p.dirZ * step;
      if (stopped) this.fizzle(p, hit.collider?.tag ?? null);
    }
  }

  frameUpdate(visualDt: number, alpha: number): void {
    if (this.count === 0) return;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i] as Projectile;
      if (!p.active) continue;
      p.root.position.set(lerp(p.prevX, p.x, alpha), p.y, lerp(p.prevZ, p.z, alpha));
      // The bolt spins about its flight axis so it reads as moving even head-on (frozen while paused).
      p.core.rotation.z += PROJECTILE_SPIN * visualDt;
    }
  }

  onFloorUnloading(): void {
    this.clear();
  }

  snapshot(): unknown {
    const r = (v: number): number => Math.round(v * 1000) / 1000;
    return {
      active: this.count,
      list: this.list().map((p) => ({
        id: p.id,
        x: r(p.x),
        z: r(p.z),
        dirX: r(p.dirX),
        dirZ: r(p.dirZ),
        speed: r(p.speed),
        team: p.team,
        reflected: p.reflected,
        sourceId: p.sourceId,
      })),
    };
  }

  dispose(): void {
    this.clear();
    for (const p of this.pool) p.coreMaterial.dispose();
    this.pool.length = 0;
    this.kit.dispose();
  }

  // ---- internals -------------------------------------------------------------------------------------

  private acquire(): Projectile | null {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i] as Projectile;
      if (!p.active) return p;
    }
    if (this.pool.length >= this.capacity) return null;
    const p = new Projectile(this.kit);
    this.pool.push(p);
    return p;
  }

  private release(p: Projectile): void {
    p.active = false;
    p.owner = null;
    p.root.visible = false;
    p.root.removeFromParent();
    this.count = Math.max(0, this.count - 1);
  }

  /**
   * Distance along this step at which the shot touches a character's capsule, Infinity when it
   * does not. The capsule is a circle on the floor plane.
   */
  private sweep(p: Projectile, step: number, c: DamageTarget): number {
    const rr = p.radius + c.radius;
    const mx = c.position.x - p.x;
    const mz = c.position.z - p.z;
    const along = mx * p.dirX + mz * p.dirZ;
    const distSq = mx * mx + mz * mz;
    if (distSq <= rr * rr) return 0;
    if (along < 0) return Infinity;
    const perpSq = distSq - along * along;
    if (perpSq > rr * rr) return Infinity;
    const t = along - Math.sqrt(rr * rr - perpSq);
    return t <= step ? Math.max(0, t) : Infinity;
  }

  private strike(p: Projectile, victim: DamageTarget): void {
    const ctx = this.ctx;
    const result = ctx.damage.deal({
      target: victim,
      attacker: p.owner,
      amount: p.damage,
      kind: p.kind,
      dirX: p.dirX,
      dirZ: p.dirZ,
      stun: p.stun,
      knockback: p.knockback,
      nonLethal: true,
      sourceId: p.sourceId,
      tags: p.tags,
    });
    if (result.info.reflected && p.reflectable) {
      this.reflect(p, victim);
      return;
    }
    if (result.cancelled && result.cancelReason === 'invulnerable') {
      // Dashed through: the shot flies on and never tests this character again.
      p.passedId = victim.id;
      return;
    }
    const pos = this.fxPos;
    pos.x = p.x;
    pos.y = p.y;
    pos.z = p.z;
    ctx.services.vfx.spawn(result.cancelled ? 'shieldHit' : 'hitSpark', pos, { color: p.coreMaterial.color.getHex() });
    ctx.services.audio.play('projectile.hit', { position: pos });
    ctx.events.emit('projectileHit', { projectileId: p.id, targetId: victim.id, applied: result.applied, x: p.x, z: p.z, colliderTag: null });
    this.release(p);
  }

  private reflect(p: Projectile, by: DamageTarget): void {
    const ctx = this.ctx;
    const from = p.owner;
    let dx = -p.dirX;
    let dz = -p.dirZ;
    if (from && from.alive && from !== by) {
      // Straight back at whoever fired it.
      const ox = from.position.x - p.x;
      const oz = from.position.z - p.z;
      const d = Math.hypot(ox, oz);
      if (d > 1e-3) {
        dx = ox / d;
        dz = oz / d;
      }
    }
    p.dirX = dx;
    p.dirZ = dz;
    p.speed *= ctx.config.balance.projectileReflectSpeed;
    p.timeLeft = p.lifetime;
    p.team = by.team;
    p.owner = by;
    p.reflected = true;
    // Tagged so that it cannot be reflected a second time.
    p.tags = p.tags === PROJECTILE_TAGS ? REFLECTED_TAGS : [...p.tags, 'reflected'];
    p.passedId = -1;
    p.root.rotation.y = dirToYaw(dx, dz);
    const pos = this.fxPos;
    pos.x = p.x;
    pos.y = p.y;
    pos.z = p.z;
    ctx.services.vfx.spawn('shieldHit', pos);
    ctx.services.audio.play('projectile.reflect', { position: pos });
    ctx.events.emit('projectileReflected', { projectileId: p.id, byId: by.id });
  }

  /** The shot ends without hitting a target: it ran out of time or hit a collider (`colliderTag`). */
  private fizzle(p: Projectile, colliderTag: string | null): void {
    const ctx = this.ctx;
    const pos = this.fxPos;
    pos.x = p.x;
    pos.y = p.y;
    pos.z = p.z;
    ctx.services.vfx.spawn('hitSpark', pos, { scale: 0.6 });
    ctx.events.emit('projectileHit', { projectileId: p.id, targetId: null, applied: 0, x: p.x, z: p.z, colliderTag });
    this.release(p);
  }
}

const PROJECTILE_TAGS: readonly string[] = Object.freeze(['projectile']);
const REFLECTED_TAGS: readonly string[] = Object.freeze(['projectile', 'reflected']);
