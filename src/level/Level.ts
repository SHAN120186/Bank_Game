import type * as THREE from 'three';
import type {
  EnemyEntryDef,
  ExitDef,
  FloorDefinition,
  HostagePlacement,
  LightDef,
  PatrolRoute,
  SpawnPoint,
  VentRouteDef,
} from '../configs/FloorDefinition';
import type { WaveDefinition } from '../configs/WaveDefinition';
import type { Vec3 } from '../core/types';
import type { QualitySettings } from '../render/Renderer';
import type { CollisionWorld } from './CollisionWorld';
import type { Interactable } from './Interactable';
import type { NavGrid } from './NavGrid';

/** A door that code can open and close (entrance doors, lift doors, armoured doors). */
export interface DoorHandle {
  readonly id: string;
  /** True once it is more than half open (bodies can pass). */
  readonly isOpen: boolean;
  /** 0 = closed, 1 = fully open. */
  readonly openness: number;
  /** A locked door ignores open() until unlocked. */
  locked: boolean;
  open(): void;
  close(): void;
  /** Sets the state at once or animated. */
  setOpen(open: boolean, instant?: boolean): void;
}

/** A non-merged scene object with its own update hooks (doors, fans, screens). */
export interface LevelDynamic {
  readonly object: THREE.Object3D | null;
  fixedUpdate?(dt: number): void;
  frameUpdate?(visualDt: number): void;
  dispose?(): void;
}

export interface LevelStats {
  /** Milliseconds LevelBuilder needed. */
  buildMs: number;
  /** Merged static meshes (draw calls of the static scene). */
  staticMeshes: number;
  /** Primitives that were merged. */
  mergedParts: number;
  triangles: number;
  colliders: number;
  navCells: number;
  walkableCells: number;
}

/**
 * A built floor: scene graph, collision world, nav grid and the gameplay data of the floor.
 * Created by LevelBuilder.build(); `dispose()` frees every GPU resource it created.
 */
export class Level {
  readonly id: string;
  readonly interactables: Interactable[] = [];
  readonly doors = new Map<string, DoorHandle>();
  readonly dynamics: LevelDynamic[] = [];
  /** Point/spot lights of the floor (from the definition and from props), for the light rig. */
  readonly lights: LightDef[] = [];
  /** Named world positions exported by props: '<propId>:<anchor>'. */
  readonly anchors = new Map<string, Vec3>();
  readonly stats: LevelStats = {
    buildMs: 0,
    staticMeshes: 0,
    mergedParts: 0,
    triangles: 0,
    colliders: 0,
    navCells: 0,
    walkableCells: 0,
  };
  private disposers: Array<() => void> = [];
  private disposed = false;

  constructor(
    readonly def: FloorDefinition,
    /** Everything visible of the floor hangs under this group. */
    readonly root: THREE.Group,
    readonly collision: CollisionWorld,
    readonly nav: NavGrid,
  ) {
    this.id = def.id;
  }

  // ---- floor data accessors --------------------------------------------------------------------

  get waves(): readonly WaveDefinition[] {
    return this.def.waves;
  }
  get hostages(): readonly HostagePlacement[] {
    return this.def.hostages;
  }
  get ventRoutes(): readonly VentRouteDef[] {
    return this.def.ventRoutes;
  }
  get exits(): readonly ExitDef[] {
    return this.def.exits;
  }
  get enemyEntries(): readonly EnemyEntryDef[] {
    return this.def.enemyEntries;
  }
  get ceilingHeight(): number {
    return this.def.surfaces.ceilingHeight;
  }

  getSpawnPoint(id: string): SpawnPoint | undefined {
    return this.def.spawnPoints.find((s) => s.id === id);
  }

  /** Spawn points carrying a tag, e.g. 'cover' or 'loot'. */
  spawnPointsWithTag(tag: string): SpawnPoint[] {
    return this.def.spawnPoints.filter((s) => s.tags?.includes(tag));
  }

  getPatrolRoute(id: string): PatrolRoute | undefined {
    return this.def.patrolRoutes.find((r) => r.id === id);
  }

  getEnemyEntry(id: string): EnemyEntryDef | undefined {
    return this.def.enemyEntries.find((e) => e.id === id);
  }

  getExit(id: string): ExitDef | undefined {
    return this.def.exits.find((e) => e.id === id);
  }

  getDoor(id: string): DoorHandle | undefined {
    return this.doors.get(id);
  }

  getInteractable(id: string): Interactable | undefined {
    return this.interactables.find((i) => i.id === id);
  }

  // ---- runtime additions -----------------------------------------------------------------------

  /** Adds an interactable at runtime (loot drops, colleagues to free). */
  addInteractable(interactable: Interactable): void {
    this.interactables.push(interactable);
    if (interactable.object3d && !interactable.object3d.parent) this.root.add(interactable.object3d);
  }

  removeInteractable(interactable: Interactable): void {
    const i = this.interactables.indexOf(interactable);
    if (i < 0) return;
    this.interactables.splice(i, 1);
    interactable.dispose?.();
    interactable.object3d?.removeFromParent();
  }

  /** Registers cleanup to run when the level is disposed. */
  onDispose(fn: () => void): void {
    this.disposers.push(fn);
  }

  // ---- updates ---------------------------------------------------------------------------------

  /** One simulation step: body separation, triggers, doors and other dynamics. */
  fixedUpdate(dt: number): void {
    this.collision.separateBodies();
    this.collision.updateTriggers(dt);
    for (let i = 0; i < this.dynamics.length; i++) this.dynamics[i]?.fixedUpdate?.(dt);
  }

  frameUpdate(visualDt: number): void {
    for (let i = 0; i < this.dynamics.length; i++) this.dynamics[i]?.frameUpdate?.(visualDt);
  }

  /**
   * Shows/hides the quality-dependent helper meshes: fake sun patches are only needed without
   * shadow maps, light shafts and lamp pools follow `quality.lightShafts`.
   */
  setQuality(quality: QualitySettings): void {
    for (const child of this.root.children) {
      if (child.name === 'static:sunPatch') child.visible = !quality.shadows;
      else if (child.name === 'static:lightShaft' || child.name === 'static:lightPool') child.visible = quality.lightShafts;
    }
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Removes the floor from the scene and frees the geometries, textures and lights it created. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const i of this.interactables) {
      i.dispose?.();
      i.object3d?.removeFromParent();
    }
    this.interactables.length = 0;
    for (const d of this.dynamics) d.dispose?.();
    this.dynamics.length = 0;
    for (const fn of this.disposers.reverse()) {
      try {
        fn();
      } catch (error) {
        console.error('[Level] dispose hook threw', error);
      }
    }
    this.disposers = [];
    this.doors.clear();
    this.anchors.clear();
    this.collision.clear();
    this.root.removeFromParent();
  }
}
