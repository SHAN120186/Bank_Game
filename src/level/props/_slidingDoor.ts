import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { CollisionLayer, type CollisionWorld, type StaticCollider } from '../CollisionWorld';
import type { DoorHandle } from '../Level';

/**
 * Two leaves that slide apart along the prop's local X. The door is a DoorHandle (open/close from
 * code) and can also behave like an automatic door: it opens while a body that is allowed through
 * stands near it.
 */
export class SlidingDoor implements DoorHandle {
  locked = false;
  private target = 0;
  private value = 0;
  private shown = -1;
  private holdOpen = 0;

  constructor(
    readonly id: string,
    private readonly left: THREE.Object3D,
    private readonly right: THREE.Object3D,
    /** How far each leaf travels, metres. */
    private readonly travel: number,
    /** Colliders that are switched off while the door is open. */
    private readonly blockers: StaticCollider[],
    private readonly options: {
      /** Seconds for a full open/close. */
      duration?: number;
      /** Automatic door sensor: world position and radius; omit for a door opened only by code. */
      sensor?: { world: CollisionWorld; x: number; z: number; radius: number };
    } = {},
  ) {}

  get openness(): number {
    return this.value;
  }
  get isOpen(): boolean {
    return this.value > 0.5;
  }
  open(): void {
    if (!this.locked) this.target = 1;
  }
  close(): void {
    this.target = 0;
  }
  setOpen(open: boolean, instant = false): void {
    if (open && this.locked) return;
    this.target = open ? 1 : 0;
    if (instant) {
      this.value = this.target;
      this.apply();
    }
  }

  fixedUpdate(dt: number): void {
    const sensor = this.options.sensor;
    if (sensor && !this.locked) {
      // Anyone who is not fenced in by the PlayerBlock layer may trigger the automatic door.
      let someone = false;
      const bodies = sensor.world.bodies;
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (!b || !b.enabled || (b.collidesWith & CollisionLayer.PlayerBlock) !== 0) continue;
        const dx = b.x - sensor.x;
        const dz = b.z - sensor.z;
        if (dx * dx + dz * dz < sensor.radius * sensor.radius) {
          someone = true;
          break;
        }
      }
      if (someone) {
        this.holdOpen = 1.2;
        this.target = 1;
      } else if (this.holdOpen > 0) {
        this.holdOpen -= dt;
        if (this.holdOpen <= 0) this.target = 0;
      }
    }
    if (this.value !== this.target) {
      const step = dt / (this.options.duration ?? 0.6);
      this.value = this.target > this.value ? Math.min(this.target, this.value + step) : Math.max(this.target, this.value - step);
      this.apply();
    }
  }

  frameUpdate(): void {
    if (this.shown === this.value) return;
    this.shown = this.value;
    // Ease the leaves; the logical state stays linear.
    const e = this.value * this.value * (3 - 2 * this.value);
    this.left.position.x = -e * this.travel;
    this.right.position.x = e * this.travel;
  }

  private apply(): void {
    const passable = this.value > 0.5;
    for (const c of this.blockers) c.enabled = !passable;
  }
}

/** Merges boxes given as [w, h, d, x, y, z] into one geometry (for dynamic door leaves). */
export function mergeBoxes(boxes: ReadonlyArray<readonly [number, number, number, number, number, number]>): THREE.BufferGeometry {
  const parts = boxes.map(([w, h, d, x, y, z]) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    return g;
  });
  const merged = BufferGeometryUtils.mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  return merged ?? new THREE.BoxGeometry(0.1, 0.1, 0.1);
}
