import type { Disposer } from '../core/types';

/**
 * Collision world on the floor plane (floors are flat; height is kept as a [y0, y1] span for the
 * camera and projectiles).
 *
 * - Static colliders: axis-aligned boxes and circles (columns), each with layer bits.
 * - Moving bodies: circles (a capsule seen from above). moveBody() slides them along statics.
 * - Queries: ray / segment / circle casts on the plane, a 3D ray for the camera, overlap tests.
 * - Trigger volumes with enter/exit callbacks.
 *
 * No allocations in the hot paths: results are written into caller-provided objects.
 */
export const CollisionLayer = {
  /** Blocks walking characters. */
  Move: 1,
  /** Blocks line of sight (enemy perception). */
  Sight: 2,
  /** Blocks projectiles. */
  Projectile: 4,
  /** The camera must not pass through it. */
  Camera: 8,
  /** Carved out of the navigation grid. */
  Nav: 16,
  /** Stops only bodies that opt in (the hero): doorways the robbers use but the hero may not leave through. */
  PlayerBlock: 32,
} as const;

/** Full-height opaque obstacle: walls, columns. */
export const LAYERS_SOLID =
  CollisionLayer.Move | CollisionLayer.Sight | CollisionLayer.Projectile | CollisionLayer.Camera | CollisionLayer.Nav;
/** Waist-high obstacle you can see and shoot over: counters, desks, benches. */
export const LAYERS_LOW = CollisionLayer.Move | CollisionLayer.Nav;
/** Glass: stops bodies and projectiles, not sight or the camera. */
export const LAYERS_GLASS = CollisionLayer.Move | CollisionLayer.Projectile | CollisionLayer.Nav;

export interface StaticCollider {
  readonly id: number;
  readonly shape: 'box' | 'circle';
  /** Bounds on the plane (for a circle: its bounding box). */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Circle centre and radius (radius 0 for boxes). */
  cx: number;
  cz: number;
  radius: number;
  /** Vertical span in metres. */
  y0: number;
  y1: number;
  /** CollisionLayer bits. */
  layers: number;
  /** Disabled colliders are ignored by everything (open doors). */
  enabled: boolean;
  /** Free-form label: 'wall', 'column', 'counter', 'door', ... */
  tag: string;
  /** Whatever created it (prop id, interactable). */
  owner: unknown;
}

export interface BoxColliderSpec {
  /** Centre and size on the plane. */
  x: number;
  z: number;
  w: number;
  d: number;
  /** Height in metres (default 3) and base (default 0). */
  h?: number;
  y?: number;
  layers?: number;
  tag?: string;
  owner?: unknown;
}

export interface CircleColliderSpec {
  x: number;
  z: number;
  r: number;
  h?: number;
  y?: number;
  layers?: number;
  tag?: string;
  owner?: unknown;
}

/** A moving character: a circle on the plane with a height. */
export interface CircleBody {
  readonly id: number;
  x: number;
  z: number;
  radius: number;
  height: number;
  /** Static layers that stop this body. Default CollisionLayer.Move. */
  collidesWith: number;
  /** When false the body ignores other bodies (dashing through a crowd, knocked-out enemies). */
  solid: boolean;
  /** Share of the separation this body takes when two bodies overlap; 0 = immovable. Default 1. */
  pushability: number;
  enabled: boolean;
  /** Bodies only fire triggers when this is true (the hero by default). */
  activatesTriggers: boolean;
  owner: unknown;
}

export interface BodySpec {
  x: number;
  z: number;
  radius: number;
  height?: number;
  collidesWith?: number;
  solid?: boolean;
  pushability?: number;
  activatesTriggers?: boolean;
  owner?: unknown;
}

export interface RayHit {
  /** Distance along the ray. */
  distance: number;
  x: number;
  z: number;
  /** Height of the hit point (3D ray only, otherwise 0). */
  y: number;
  /** Surface normal on the plane. */
  nx: number;
  nz: number;
  collider: StaticCollider | null;
}

export function createRayHit(): RayHit {
  return { distance: 0, x: 0, z: 0, y: 0, nx: 0, nz: 0, collider: null };
}

export interface MoveResult {
  /** True when the body touched a static collider during the move. */
  blocked: boolean;
  /** Normal of the last contact. */
  nx: number;
  nz: number;
  /** Displacement actually achieved. */
  movedX: number;
  movedZ: number;
}

export function createMoveResult(): MoveResult {
  return { blocked: false, nx: 0, nz: 0, movedX: 0, movedZ: 0 };
}

export interface TriggerVolume {
  readonly id: string;
  readonly shape: 'box' | 'circle';
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
  radius: number;
  enabled: boolean;
  /** Remove itself after the first enter. */
  once: boolean;
  onEnter?: (body: CircleBody) => void;
  onExit?: (body: CircleBody) => void;
  onStay?: (body: CircleBody, dt: number) => void;
  owner: unknown;
  /** Ids of bodies currently inside (maintained by the world). */
  readonly inside: Set<number>;
}

export interface TriggerSpec {
  id: string;
  /** Box: x, z, w, d. Circle: x, z, r. */
  x: number;
  z: number;
  w?: number;
  d?: number;
  r?: number;
  once?: boolean;
  onEnter?: (body: CircleBody) => void;
  onExit?: (body: CircleBody) => void;
  onStay?: (body: CircleBody, dt: number) => void;
  owner?: unknown;
}

const EPS = 1e-6;
const scratchMove = createMoveResult();

export class CollisionWorld {
  readonly statics: StaticCollider[] = [];
  readonly bodies: CircleBody[] = [];
  readonly triggers: TriggerVolume[] = [];
  private nextId = 1;

  // ---- construction --------------------------------------------------------------------------

  addBox(spec: BoxColliderSpec): StaticCollider {
    const hw = Math.abs(spec.w) / 2;
    const hd = Math.abs(spec.d) / 2;
    const y0 = spec.y ?? 0;
    const c: StaticCollider = {
      id: this.nextId++,
      shape: 'box',
      minX: spec.x - hw,
      maxX: spec.x + hw,
      minZ: spec.z - hd,
      maxZ: spec.z + hd,
      cx: spec.x,
      cz: spec.z,
      radius: 0,
      y0,
      y1: y0 + (spec.h ?? 3),
      layers: spec.layers ?? LAYERS_SOLID,
      enabled: true,
      tag: spec.tag ?? '',
      owner: spec.owner ?? null,
    };
    this.statics.push(c);
    return c;
  }

  addCircle(spec: CircleColliderSpec): StaticCollider {
    const y0 = spec.y ?? 0;
    const c: StaticCollider = {
      id: this.nextId++,
      shape: 'circle',
      minX: spec.x - spec.r,
      maxX: spec.x + spec.r,
      minZ: spec.z - spec.r,
      maxZ: spec.z + spec.r,
      cx: spec.x,
      cz: spec.z,
      radius: spec.r,
      y0,
      y1: y0 + (spec.h ?? 3),
      layers: spec.layers ?? LAYERS_SOLID,
      enabled: true,
      tag: spec.tag ?? '',
      owner: spec.owner ?? null,
    };
    this.statics.push(c);
    return c;
  }

  removeStatic(collider: StaticCollider): void {
    const i = this.statics.indexOf(collider);
    if (i >= 0) this.statics.splice(i, 1);
  }

  addBody(spec: BodySpec): CircleBody {
    const body: CircleBody = {
      id: this.nextId++,
      x: spec.x,
      z: spec.z,
      radius: spec.radius,
      height: spec.height ?? 1.8,
      collidesWith: spec.collidesWith ?? CollisionLayer.Move,
      solid: spec.solid ?? true,
      pushability: spec.pushability ?? 1,
      enabled: true,
      activatesTriggers: spec.activatesTriggers ?? false,
      owner: spec.owner ?? null,
    };
    this.bodies.push(body);
    return body;
  }

  removeBody(body: CircleBody): void {
    const i = this.bodies.indexOf(body);
    if (i >= 0) this.bodies.splice(i, 1);
    for (const t of this.triggers) t.inside.delete(body.id);
  }

  addTrigger(spec: TriggerSpec): TriggerVolume {
    const isCircle = spec.r !== undefined;
    const hw = isCircle ? (spec.r as number) : (spec.w ?? 1) / 2;
    const hd = isCircle ? (spec.r as number) : (spec.d ?? 1) / 2;
    const t: TriggerVolume = {
      id: spec.id,
      shape: isCircle ? 'circle' : 'box',
      minX: spec.x - hw,
      maxX: spec.x + hw,
      minZ: spec.z - hd,
      maxZ: spec.z + hd,
      cx: spec.x,
      cz: spec.z,
      radius: isCircle ? (spec.r as number) : 0,
      enabled: true,
      once: spec.once ?? false,
      onEnter: spec.onEnter,
      onExit: spec.onExit,
      onStay: spec.onStay,
      owner: spec.owner ?? null,
      inside: new Set<number>(),
    };
    this.triggers.push(t);
    return t;
  }

  removeTrigger(trigger: TriggerVolume | string): void {
    const i = this.triggers.findIndex((t) => t === trigger || t.id === trigger);
    if (i >= 0) this.triggers.splice(i, 1);
  }

  /** Convenience: add a trigger and get a disposer. */
  trigger(spec: TriggerSpec): Disposer {
    const t = this.addTrigger(spec);
    return () => this.removeTrigger(t);
  }

  clear(): void {
    this.statics.length = 0;
    this.bodies.length = 0;
    this.triggers.length = 0;
  }

  // ---- movement ------------------------------------------------------------------------------

  /**
   * Moves a body by (dx, dz), sliding along static colliders. Long moves are sub-stepped so a
   * fast dash cannot tunnel through a thin wall. Returns `out` (or an internal scratch object).
   */
  moveBody(body: CircleBody, dx: number, dz: number, out: MoveResult = scratchMove): MoveResult {
    out.blocked = false;
    out.nx = 0;
    out.nz = 0;
    const startX = body.x;
    const startZ = body.z;
    const dist = Math.hypot(dx, dz);
    if (dist > EPS) {
      const maxStep = Math.max(0.05, body.radius * 0.5);
      const steps = Math.max(1, Math.ceil(dist / maxStep));
      const sx = dx / steps;
      const sz = dz / steps;
      for (let i = 0; i < steps; i++) {
        body.x += sx;
        body.z += sz;
        this.resolveStatics(body, out);
      }
    } else {
      this.resolveStatics(body, out);
    }
    out.movedX = body.x - startX;
    out.movedZ = body.z - startZ;
    return out;
  }

  /** Pushes a body out of every static collider it overlaps. Returns true when it was touching. */
  resolveStatics(body: CircleBody, out?: MoveResult): boolean {
    let touched = false;
    const mask = body.collidesWith;
    const r = body.radius;
    for (let iter = 0; iter < 4; iter++) {
      let any = false;
      for (let i = 0; i < this.statics.length; i++) {
        const c = this.statics[i] as StaticCollider;
        if (!c.enabled || (c.layers & mask) === 0) continue;
        if (body.x + r <= c.minX || body.x - r >= c.maxX || body.z + r <= c.minZ || body.z - r >= c.maxZ) continue;
        let nx = 0;
        let nz = 0;
        let depth = 0;
        if (c.shape === 'circle') {
          const ox = body.x - c.cx;
          const oz = body.z - c.cz;
          const d = Math.hypot(ox, oz);
          const minDist = r + c.radius;
          if (d >= minDist) continue;
          if (d > EPS) {
            nx = ox / d;
            nz = oz / d;
          } else {
            nx = 1;
            nz = 0;
          }
          depth = minDist - d;
        } else {
          const px = body.x < c.minX ? c.minX : body.x > c.maxX ? c.maxX : body.x;
          const pz = body.z < c.minZ ? c.minZ : body.z > c.maxZ ? c.maxZ : body.z;
          const ox = body.x - px;
          const oz = body.z - pz;
          const d2 = ox * ox + oz * oz;
          if (d2 > EPS * EPS) {
            // Centre outside the box: push away from the closest point.
            if (d2 >= r * r) continue;
            const d = Math.sqrt(d2);
            nx = ox / d;
            nz = oz / d;
            depth = r - d;
          } else {
            // Centre inside the box: leave through the nearest face.
            const left = body.x - c.minX;
            const right = c.maxX - body.x;
            const top = body.z - c.minZ;
            const bottom = c.maxZ - body.z;
            const m = Math.min(left, right, top, bottom);
            if (m === left) {
              nx = -1;
              depth = left + r;
            } else if (m === right) {
              nx = 1;
              depth = right + r;
            } else if (m === top) {
              nz = -1;
              depth = top + r;
            } else {
              nz = 1;
              depth = bottom + r;
            }
          }
        }
        body.x += nx * depth;
        body.z += nz * depth;
        any = true;
        touched = true;
        if (out) {
          out.blocked = true;
          out.nx = nx;
          out.nz = nz;
        }
      }
      if (!any) break;
    }
    return touched;
  }

  /**
   * Pushes overlapping solid bodies apart (shares decided by pushability), then makes sure nobody
   * was pushed into a wall. Call once per simulation step after everything has moved.
   */
  separateBodies(): void {
    const bodies = this.bodies;
    const n = bodies.length;
    for (let i = 0; i < n; i++) {
      const a = bodies[i] as CircleBody;
      if (!a.enabled || !a.solid) continue;
      for (let j = i + 1; j < n; j++) {
        const b = bodies[j] as CircleBody;
        if (!b.enabled || !b.solid) continue;
        const ox = b.x - a.x;
        const oz = b.z - a.z;
        const minDist = a.radius + b.radius;
        const d2 = ox * ox + oz * oz;
        if (d2 >= minDist * minDist) continue;
        const total = a.pushability + b.pushability;
        if (total <= 0) continue;
        let d = Math.sqrt(d2);
        let nx: number;
        let nz: number;
        if (d > EPS) {
          nx = ox / d;
          nz = oz / d;
        } else {
          // Exactly on top of each other: pick a deterministic direction from the ids.
          const ang = ((a.id * 31 + b.id * 17) % 628) / 100;
          nx = Math.cos(ang);
          nz = Math.sin(ang);
          d = 0;
        }
        const overlap = minDist - d;
        const shareA = a.pushability / total;
        const shareB = b.pushability / total;
        a.x -= nx * overlap * shareA;
        a.z -= nz * overlap * shareA;
        b.x += nx * overlap * shareB;
        b.z += nz * overlap * shareB;
        if (shareA > 0) this.resolveStatics(a);
        if (shareB > 0) this.resolveStatics(b);
      }
    }
  }

  // ---- queries -------------------------------------------------------------------------------

  /** True when a circle at (x, z) overlaps an enabled static collider on any of the mask layers. */
  circleBlocked(x: number, z: number, radius: number, mask: number = CollisionLayer.Move): boolean {
    for (let i = 0; i < this.statics.length; i++) {
      const c = this.statics[i] as StaticCollider;
      if (!c.enabled || (c.layers & mask) === 0) continue;
      if (CollisionWorld.circleOverlaps(c, x, z, radius)) return true;
    }
    return false;
  }

  /** Collects the static colliders a circle overlaps. */
  overlapCircle(x: number, z: number, radius: number, mask: number, out: StaticCollider[]): StaticCollider[] {
    for (let i = 0; i < this.statics.length; i++) {
      const c = this.statics[i] as StaticCollider;
      if (!c.enabled || (c.layers & mask) === 0) continue;
      if (CollisionWorld.circleOverlaps(c, x, z, radius)) out.push(c);
    }
    return out;
  }

  /** Collects enabled bodies whose circle touches the query circle. */
  bodiesInCircle(x: number, z: number, radius: number, out: CircleBody[], exclude?: CircleBody): CircleBody[] {
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i] as CircleBody;
      if (!b.enabled || b === exclude) continue;
      const rr = radius + b.radius;
      const ox = b.x - x;
      const oz = b.z - z;
      if (ox * ox + oz * oz <= rr * rr) out.push(b);
    }
    return out;
  }

  /**
   * Ray on the floor plane against static colliders. (dx, dz) need not be normalised.
   * `pad` grows every collider (a cheap circle cast for a body of that radius).
   * Returns true and fills `out` with the nearest hit within maxDistance.
   */
  raycast(
    ox: number,
    oz: number,
    dx: number,
    dz: number,
    maxDistance: number,
    mask: number,
    out?: RayHit,
    pad = 0,
  ): boolean {
    const len = Math.hypot(dx, dz);
    if (len < EPS) return false;
    const ux = dx / len;
    const uz = dz / len;
    let best = maxDistance;
    let bestC: StaticCollider | null = null;
    let bnx = 0;
    let bnz = 0;
    for (let i = 0; i < this.statics.length; i++) {
      const c = this.statics[i] as StaticCollider;
      if (!c.enabled || (c.layers & mask) === 0) continue;
      if (c.shape === 'circle') {
        const rr = c.radius + pad;
        const mx = ox - c.cx;
        const mz = oz - c.cz;
        const b = mx * ux + mz * uz;
        const cc = mx * mx + mz * mz - rr * rr;
        if (cc > 0 && b > 0) continue;
        const disc = b * b - cc;
        if (disc < 0) continue;
        let t = -b - Math.sqrt(disc);
        if (t < 0) t = 0;
        if (t < best) {
          best = t;
          bestC = c;
          const hx = ox + ux * t - c.cx;
          const hz = oz + uz * t - c.cz;
          const hl = Math.hypot(hx, hz) || 1;
          bnx = hx / hl;
          bnz = hz / hl;
        }
      } else {
        const minX = c.minX - pad;
        const maxX = c.maxX + pad;
        const minZ = c.minZ - pad;
        const maxZ = c.maxZ + pad;
        let tmin = 0;
        let tmax = best;
        let nx = 0;
        let nz = 0;
        if (Math.abs(ux) < EPS) {
          if (ox < minX || ox > maxX) continue;
        } else {
          const inv = 1 / ux;
          let t1 = (minX - ox) * inv;
          let t2 = (maxX - ox) * inv;
          let n = -1;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
            n = 1;
          }
          if (t1 > tmin) {
            tmin = t1;
            nx = n;
            nz = 0;
          }
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) continue;
        }
        if (Math.abs(uz) < EPS) {
          if (oz < minZ || oz > maxZ) continue;
        } else {
          const inv = 1 / uz;
          let t1 = (minZ - oz) * inv;
          let t2 = (maxZ - oz) * inv;
          let n = -1;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
            n = 1;
          }
          if (t1 > tmin) {
            tmin = t1;
            nx = 0;
            nz = n;
          }
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) continue;
        }
        if (tmin < best) {
          best = tmin;
          bestC = c;
          bnx = nx;
          bnz = nz;
        }
      }
    }
    if (!bestC) return false;
    if (out) {
      out.distance = best;
      out.x = ox + ux * best;
      out.z = oz + uz * best;
      out.y = 0;
      out.nx = bnx;
      out.nz = bnz;
      out.collider = bestC;
    }
    return true;
  }

  /** True when the straight segment a-b is free of colliders on the mask layers. */
  segmentClear(ax: number, az: number, bx: number, bz: number, mask: number, pad = 0): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < EPS) return !this.circleBlocked(ax, az, Math.max(pad, 0.001), mask);
    return !this.raycast(ax, az, dx, dz, len, mask, undefined, pad);
  }

  /** Line of sight between two points (Sight layer). */
  hasLineOfSight(ax: number, az: number, bx: number, bz: number): boolean {
    return this.segmentClear(ax, az, bx, bz, CollisionLayer.Sight);
  }

  /**
   * True when a melee swing from a to b is not stopped on the way: nothing opaque (Sight) and no
   * glass (Projectile) in between. A bare waist-high counter or desk does not stop a swing.
   */
  meleeClear(ax: number, az: number, bx: number, bz: number): boolean {
    return this.segmentClear(ax, az, bx, bz, CollisionLayer.Sight | CollisionLayer.Projectile);
  }

  /**
   * 3D ray against the colliders treated as vertical prisms/cylinders spanning [y0, y1].
   * Used by the camera (a low counter does not block a ray that passes above it).
   * Direction need not be normalised; `pad` grows the colliders in every direction.
   */
  raycast3(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDistance: number,
    mask: number,
    out?: RayHit,
    pad = 0,
  ): boolean {
    const len = Math.hypot(dx, dy, dz);
    if (len < EPS) return false;
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    let best = maxDistance;
    let bestC: StaticCollider | null = null;
    for (let i = 0; i < this.statics.length; i++) {
      const c = this.statics[i] as StaticCollider;
      if (!c.enabled || (c.layers & mask) === 0) continue;
      const y0 = c.y0 - pad;
      const y1 = c.y1 + pad;
      // Vertical slab first (cheap reject for everything the ray passes over).
      let tmin = 0;
      let tmax = best;
      if (Math.abs(uy) < EPS) {
        if (oy < y0 || oy > y1) continue;
      } else {
        const inv = 1 / uy;
        let t1 = (y0 - oy) * inv;
        let t2 = (y1 - oy) * inv;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) continue;
      }
      if (c.shape === 'circle') {
        // Infinite cylinder on the plane, then intersect its interval with the vertical slab.
        const rr = c.radius + pad;
        const mx = ox - c.cx;
        const mz = oz - c.cz;
        const a = ux * ux + uz * uz;
        if (a < EPS) {
          if (mx * mx + mz * mz > rr * rr) continue;
        } else {
          const b = mx * ux + mz * uz;
          const cc = mx * mx + mz * mz - rr * rr;
          const disc = b * b - a * cc;
          if (disc < 0) continue;
          const sq = Math.sqrt(disc);
          const t1 = (-b - sq) / a;
          const t2 = (-b + sq) / a;
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) continue;
        }
      } else {
        const minX = c.minX - pad;
        const maxX = c.maxX + pad;
        const minZ = c.minZ - pad;
        const maxZ = c.maxZ + pad;
        if (Math.abs(ux) < EPS) {
          if (ox < minX || ox > maxX) continue;
        } else {
          const inv = 1 / ux;
          let t1 = (minX - ox) * inv;
          let t2 = (maxX - ox) * inv;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
          }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) continue;
        }
        if (Math.abs(uz) < EPS) {
          if (oz < minZ || oz > maxZ) continue;
        } else {
          const inv = 1 / uz;
          let t1 = (minZ - oz) * inv;
          let t2 = (maxZ - oz) * inv;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
          }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) continue;
        }
      }
      if (tmin < best) {
        best = tmin;
        bestC = c;
      }
    }
    if (!bestC) return false;
    if (out) {
      out.distance = best;
      out.x = ox + ux * best;
      out.y = oy + uy * best;
      out.z = oz + uz * best;
      out.nx = 0;
      out.nz = 0;
      out.collider = bestC;
    }
    return true;
  }

  // ---- triggers ------------------------------------------------------------------------------

  /** Fires enter/stay/exit callbacks for bodies with activatesTriggers. Once per simulation step. */
  updateTriggers(dt: number): void {
    if (this.triggers.length === 0) return;
    for (let ti = this.triggers.length - 1; ti >= 0; ti--) {
      const t = this.triggers[ti] as TriggerVolume;
      if (!t.enabled) continue;
      let remove = false;
      for (let bi = 0; bi < this.bodies.length; bi++) {
        const b = this.bodies[bi] as CircleBody;
        if (!b.activatesTriggers) continue;
        const inside = b.enabled && CollisionWorld.pointInTrigger(t, b.x, b.z);
        const was = t.inside.has(b.id);
        if (inside && !was) {
          t.inside.add(b.id);
          t.onEnter?.(b);
          if (t.once) remove = true;
        } else if (!inside && was) {
          t.inside.delete(b.id);
          t.onExit?.(b);
        } else if (inside) {
          t.onStay?.(b, dt);
        }
      }
      if (remove) {
        const idx = this.triggers.indexOf(t);
        if (idx >= 0) this.triggers.splice(idx, 1);
      }
    }
  }

  private static pointInTrigger(t: TriggerVolume, x: number, z: number): boolean {
    if (t.shape === 'circle') {
      const ox = x - t.cx;
      const oz = z - t.cz;
      return ox * ox + oz * oz <= t.radius * t.radius;
    }
    return x >= t.minX && x <= t.maxX && z >= t.minZ && z <= t.maxZ;
  }

  private static circleOverlaps(c: StaticCollider, x: number, z: number, radius: number): boolean {
    if (x + radius <= c.minX || x - radius >= c.maxX || z + radius <= c.minZ || z - radius >= c.maxZ) return false;
    if (c.shape === 'circle') {
      const ox = x - c.cx;
      const oz = z - c.cz;
      const rr = radius + c.radius;
      return ox * ox + oz * oz < rr * rr;
    }
    const px = x < c.minX ? c.minX : x > c.maxX ? c.maxX : x;
    const pz = z < c.minZ ? c.minZ : z > c.maxZ ? c.maxZ : z;
    const ox = x - px;
    const oz = z - pz;
    return ox * ox + oz * oz < radius * radius;
  }
}
