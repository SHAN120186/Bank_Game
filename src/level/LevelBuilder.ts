import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import type { FloorDefinition, LightDef, PropPlacement, WallDef } from '../configs/FloorDefinition';
import type { GameContext } from '../core/GameContext';
import type { Registry, RegistryEntry } from '../core/Registry';
import { Rng } from '../core/Rng';
import type { Vec3 } from '../core/types';
import type { MaterialId, MaterialLibrary } from '../render/materials';
import type { QualitySettings } from '../render/Renderer';
import { QUALITY_PRESETS } from '../render/Renderer';
import { CollisionWorld, LAYERS_SOLID, type StaticCollider } from './CollisionWorld';
import type { InteractableKindDefinition } from './Interactable';
import { Level, type DoorHandle, type LevelDynamic } from './Level';
import { NavGrid } from './NavGrid';

/**
 * Turns a data-only FloorDefinition into a Level: merged static meshes (one per material),
 * colliders, a nav grid, dynamic objects (doors), lights and interactables.
 *
 * Props are small build scripts registered in `src/level/props/`; they receive a PropBuilder whose
 * coordinates are local to the placement (x right, y up, z "front" of the prop).
 */
export interface PartOptions {
  /** Local Euler rotation of the part (radians, applied X then Y then Z). */
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  /** Default true (ignored for transparent/unlit materials, which never cast). */
  castShadow?: boolean;
  /** Default true. */
  receiveShadow?: boolean;
}

export interface CylinderOptions extends PartOptions {
  /** Radial segments. Default 12. */
  segments?: number;
  /** Leave the caps off. */
  open?: boolean;
}

export interface SphereOptions extends PartOptions {
  sx?: number;
  sy?: number;
  sz?: number;
  segments?: number;
}

export interface ColliderOptions {
  /** Height and base, metres. Defaults: h 3, y = placement y. */
  h?: number;
  y?: number;
  /** CollisionLayer bits. Default LAYERS_SOLID. */
  layers?: number;
  tag?: string;
}

export interface DynamicHooks {
  fixedUpdate?(dt: number): void;
  frameUpdate?(visualDt: number): void;
  dispose?(): void;
}

export interface PropDefinition extends RegistryEntry {
  /** Kind id used in FloorDefinition.props[].kind. */
  readonly id: string;
  build(pb: PropBuilder, params: Record<string, unknown>): void;
}

/** Declares a prop with typed, defaulted params. */
export function defineProp<P extends object>(
  id: string,
  defaults: P,
  build: (pb: PropBuilder, params: P) => void,
): PropDefinition {
  return {
    id,
    build(pb, params) {
      build(pb, { ...defaults, ...(params as Partial<P>) });
    },
  };
}

export interface LevelBuildDeps {
  materials: MaterialLibrary;
  props: Registry<PropDefinition>;
  interactables: Registry<InteractableKindDefinition>;
  /** Defaults to the medium preset. */
  quality?: QualitySettings;
  /** Needed to create interactables. Omit to build geometry, colliders and nav only. */
  ctx?: GameContext;
}

interface Bucket {
  materialId: string;
  castShadow: boolean;
  receiveShadow: boolean;
  geometries: THREE.BufferGeometry[];
}

const tmpMatrix = new THREE.Matrix4();
const tmpLocal = new THREE.Matrix4();
const tmpQuat = new THREE.Quaternion();
const tmpEuler = new THREE.Euler();
const tmpPos = new THREE.Vector3();
const tmpScale = new THREE.Vector3(1, 1, 1);
const tmpVec = new THREE.Vector3();

function fract(v: number): number {
  return v - Math.floor(v);
}

/** Geometry/collider sink shared by the floor shell and all props of one build. */
class BuildState {
  readonly buckets = new Map<string, Bucket>();
  readonly world = new CollisionWorld();
  readonly lights: LightDef[] = [];
  readonly dynamics: LevelDynamic[] = [];
  readonly doors = new Map<string, DoorHandle>();
  readonly anchors = new Map<string, Vec3>();
  readonly root = new THREE.Group();
  parts = 0;

  constructor(
    readonly def: FloorDefinition,
    readonly materials: MaterialLibrary,
    readonly quality: QualitySettings,
  ) {
    this.root.name = `floor:${def.id}`;
  }

  /** Adds a geometry already expressed in world space. Takes ownership of it. */
  push(materialId: string, geometry: THREE.BufferGeometry, castShadow: boolean, receiveShadow: boolean): void {
    const info = this.materials.info(materialId);
    const cast = castShadow && !info.transparent && !info.unlit;
    const recv = receiveShadow && !info.unlit;
    const key = `${materialId}|${cast ? 1 : 0}|${recv ? 1 : 0}`;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { materialId, castShadow: cast, receiveShadow: recv, geometries: [] };
      this.buckets.set(key, bucket);
    }
    bucket.geometries.push(normaliseGeometry(geometry));
    this.parts++;
  }
}

/** Makes every geometry mergeable: indexed, with position/normal/uv only. */
function normaliseGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geometry;
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
  }
  if (!g.index) {
    const count = g.getAttribute('position').count;
    const index = new Uint32Array(count);
    for (let i = 0; i < count; i++) index[i] = i;
    g.setIndex(new THREE.BufferAttribute(index, 1));
  }
  g.morphAttributes = {};
  g.clearGroups();
  return g;
}

/** Rewrites box UVs so one texture repeat covers `uvScale` metres on every face. */
function worldUvBox(geometry: THREE.BoxGeometry, w: number, h: number, d: number, uvScale: number, ox: number, oy: number): void {
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  // Face order of BoxGeometry: +x, -x, +y, -y, +z, -z (4 vertices each).
  const dims: Array<[number, number]> = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let face = 0; face < 6; face++) {
    const [du, dv] = dims[face] as [number, number];
    for (let i = 0; i < 4; i++) {
      const idx = face * 4 + i;
      uv.setXY(idx, (uv.getX(idx) * du) / uvScale + ox, (uv.getY(idx) * dv) / uvScale + oy);
    }
  }
}

export class PropBuilder {
  /** Deterministic random numbers for this placement (plant leaves, small variations). */
  readonly rng: Rng;
  private readonly matrix = new THREE.Matrix4();
  private readonly cos: number;
  private readonly sin: number;

  /** @internal */
  constructor(
    private readonly state: BuildState,
    /** The placement being built. */
    readonly placement: Readonly<PropPlacement>,
    index: number,
  ) {
    const rot = placement.rot ?? 0;
    this.cos = Math.cos(rot);
    this.sin = Math.sin(rot);
    tmpQuat.setFromAxisAngle(tmpVec.set(0, 1, 0), rot);
    this.matrix.compose(tmpPos.set(placement.x, placement.y ?? 0, placement.z), tmpQuat, tmpScale.set(1, 1, 1));
    this.rng = new Rng(`${state.def.id}:${placement.kind}:${placement.id ?? index}`);
  }

  // ---- context -------------------------------------------------------------------------------

  get floor(): Readonly<FloorDefinition> {
    return this.state.def;
  }
  get quality(): QualitySettings {
    return this.state.quality;
  }
  get materials(): MaterialLibrary {
    return this.state.materials;
  }
  get ceilingHeight(): number {
    return this.state.def.surfaces.ceilingHeight;
  }
  /** Yaw of the placement. */
  get rot(): number {
    return this.placement.rot ?? 0;
  }
  /** Stable id of the placement ('<kind>@x,z' when the floor data gives none). */
  get id(): string {
    return this.placement.id ?? `${this.placement.kind}@${this.placement.x},${this.placement.z}`;
  }

  /** Local point -> world point. */
  toWorld(x: number, y: number, z: number, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
    out.x = this.placement.x + x * this.cos + z * this.sin;
    out.y = (this.placement.y ?? 0) + y;
    out.z = this.placement.z - x * this.sin + z * this.cos;
    return out;
  }

  /** Local direction on the floor plane -> world direction. */
  dirToWorld(x: number, z: number, out: { x: number; z: number } = { x: 0, z: 0 }): { x: number; z: number } {
    out.x = x * this.cos + z * this.sin;
    out.z = -x * this.sin + z * this.cos;
    return out;
  }

  /** World direction -> local direction (e.g. the sun direction for light shafts). */
  dirToLocal(x: number, z: number, out: { x: number; z: number } = { x: 0, z: 0 }): { x: number; z: number } {
    out.x = x * this.cos - z * this.sin;
    out.z = x * this.sin + z * this.cos;
    return out;
  }

  // ---- static geometry (merged per material) -----------------------------------------------------

  /** Box centred at the local point (x, y, z). */
  box(material: MaterialId, w: number, h: number, d: number, x: number, y: number, z: number, opts: PartOptions = {}): this {
    const geometry = new THREE.BoxGeometry(w, h, d);
    const info = this.state.materials.info(material);
    if (info.uvScale > 0) {
      const wp = this.toWorld(x, y, z);
      worldUvBox(geometry, w, h, d, info.uvScale, fract(wp.x * 0.37 + wp.z * 0.19), fract(wp.y * 0.23 + wp.z * 0.41));
    }
    return this.geometry(material, geometry, x, y, z, opts);
  }

  /** Upright cylinder (or cone when one radius is 0) centred at the local point. */
  cylinder(
    material: MaterialId,
    radiusTop: number,
    radiusBottom: number,
    h: number,
    x: number,
    y: number,
    z: number,
    opts: CylinderOptions = {},
  ): this {
    const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, h, opts.segments ?? 12, 1, opts.open ?? false);
    const info = this.state.materials.info(material);
    if (info.uvScale > 0) {
      const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
      const around = (Math.PI * (radiusTop + radiusBottom)) / info.uvScale;
      const up = h / info.uvScale;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(around)), uv.getY(i) * up);
    }
    return this.geometry(material, geometry, x, y, z, opts);
  }

  sphere(material: MaterialId, radius: number, x: number, y: number, z: number, opts: SphereOptions = {}): this {
    const seg = opts.segments ?? 10;
    const geometry = new THREE.SphereGeometry(radius, seg, Math.max(4, Math.round(seg * 0.7)));
    if (opts.sx !== undefined || opts.sy !== undefined || opts.sz !== undefined) {
      geometry.scale(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
    }
    return this.geometry(material, geometry, x, y, z, opts);
  }

  /** Horizontal rectangle facing up, centred at the local point (rugs, decals, light pools). */
  plane(material: MaterialId, w: number, d: number, x: number, y: number, z: number, opts: PartOptions = {}): this {
    const geometry = new THREE.PlaneGeometry(w, d);
    geometry.rotateX(-Math.PI / 2);
    const info = this.state.materials.info(material);
    if (info.uvScale > 0) {
      const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / info.uvScale, (uv.getY(i) * d) / info.uvScale);
    }
    return this.geometry(material, geometry, x, y, z, opts);
  }

  /** Vertical rectangle facing local +Z, centred at the local point (signs, screens, backdrops). */
  quad(material: MaterialId, w: number, h: number, x: number, y: number, z: number, opts: PartOptions = {}): this {
    return this.geometry(material, new THREE.PlaneGeometry(w, h), x, y, z, opts);
  }

  /**
   * Any geometry authored around its own origin, placed at the local point. The builder takes
   * ownership (it is merged and disposed).
   */
  geometry(material: MaterialId, geometry: THREE.BufferGeometry, x = 0, y = 0, z = 0, opts: PartOptions = {}): this {
    tmpEuler.set(opts.rotX ?? 0, opts.rotY ?? 0, opts.rotZ ?? 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpLocal.compose(tmpPos.set(x, y, z), tmpQuat, tmpScale.set(1, 1, 1));
    tmpMatrix.multiplyMatrices(this.matrix, tmpLocal);
    geometry.applyMatrix4(tmpMatrix);
    this.state.push(material, geometry, opts.castShadow ?? true, opts.receiveShadow ?? true);
    return this;
  }

  // ---- collision ---------------------------------------------------------------------------------

  /**
   * Box collider with local centre (x, z) and local size (w along x, d along z). Colliders are
   * axis-aligned: for a placement that is not rotated by a multiple of 90 degrees the bounding box
   * of the rotated rectangle is used.
   */
  collideBox(w: number, d: number, x = 0, z = 0, opts: ColliderOptions = {}): StaticCollider {
    const c = this.toWorld(x, 0, z);
    const ww = Math.abs(w * this.cos) + Math.abs(d * this.sin);
    const wd = Math.abs(w * this.sin) + Math.abs(d * this.cos);
    return this.state.world.addBox({
      x: c.x,
      z: c.z,
      w: ww,
      d: wd,
      h: opts.h ?? 3,
      y: (this.placement.y ?? 0) + (opts.y ?? 0),
      layers: opts.layers ?? LAYERS_SOLID,
      tag: opts.tag ?? this.placement.kind,
      owner: this.id,
    });
  }

  collideCircle(r: number, x = 0, z = 0, opts: ColliderOptions = {}): StaticCollider {
    const c = this.toWorld(x, 0, z);
    return this.state.world.addCircle({
      x: c.x,
      z: c.z,
      r,
      h: opts.h ?? 3,
      y: (this.placement.y ?? 0) + (opts.y ?? 0),
      layers: opts.layers ?? LAYERS_SOLID,
      tag: opts.tag ?? this.placement.kind,
      owner: this.id,
    });
  }

  // ---- lights, dynamics, anchors -------------------------------------------------------------------

  /** Adds a floor light at a local position (subject to the quality light budget). */
  light(def: Omit<LightDef, 'x' | 'y' | 'z' | 'target'> & { x: number; y: number; z: number; target?: Vec3 }): this {
    const p = this.toWorld(def.x, def.y, def.z);
    const light: LightDef = { ...def, x: p.x, y: p.y, z: p.z };
    if (def.target) light.target = this.toWorld(def.target.x, def.target.y, def.target.z);
    this.state.lights.push(light);
    return this;
  }

  /**
   * Adds a non-merged object (door leaves, anything that moves). It is placed at the prop's
   * transform; its geometries and non-library materials are disposed with the level.
   */
  dynamic<T extends THREE.Object3D>(object: T, hooks: DynamicHooks = {}): T {
    const holder = new THREE.Group();
    holder.name = `prop:${this.id}`;
    holder.applyMatrix4(this.matrix);
    holder.add(object);
    this.state.root.add(holder);
    this.state.dynamics.push({ object: holder, ...hooks });
    return object;
  }

  /** Registers a door under the placement id so gameplay can find it with level.getDoor(id). */
  door(handle: DoorHandle): this {
    this.state.doors.set(handle.id, handle);
    return this;
  }

  /** Exports a named world position: level.anchors.get('<placement id>:<name>'). */
  anchor(name: string, x: number, y: number, z: number): this {
    this.state.anchors.set(`${this.id}:${name}`, this.toWorld(x, y, z));
    return this;
  }

  /** The collision world being built (for dynamics that toggle colliders). */
  get world(): CollisionWorld {
    return this.state.world;
  }
}

export class LevelBuilder {
  /** Builds a floor. Throws on unknown prop/interactable kinds so data mistakes surface early. */
  static build(def: FloorDefinition, deps: LevelBuildDeps): Level {
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const quality = deps.quality ?? QUALITY_PRESETS.medium;
    const state = new BuildState(def, deps.materials, quality);

    LevelBuilder.buildShell(state);
    def.props.forEach((placement, index) => {
      const prop = deps.props.require(placement.kind);
      prop.build(new PropBuilder(state, placement, index), placement.params ?? {});
    });

    const nav = NavGrid.fromWorld(state.world, {
      minX: def.bounds.minX,
      maxX: def.bounds.maxX,
      minZ: def.bounds.minZ,
      maxZ: def.bounds.maxZ,
    });
    const level = new Level(def, state.root, state.world, nav);
    for (const [id, door] of state.doors) level.doors.set(id, door);
    for (const [id, pos] of state.anchors) level.anchors.set(id, pos);
    level.dynamics.push(...state.dynamics);
    level.lights.push(...def.lights, ...state.lights);

    LevelBuilder.mergeBuckets(state, level, deps.materials);
    level.setQuality(quality);

    // Dynamic objects: free their geometry and any material the library does not own.
    level.onDispose(() => {
      for (const dyn of state.dynamics) {
        dyn.object?.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.geometry.dispose();
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            if (deps.materials.owns(mat)) continue;
            for (const value of Object.values(mat)) {
              if (value && (value as THREE.Texture).isTexture) (value as THREE.Texture).dispose();
            }
            mat.dispose();
          }
        });
      }
    });

    if (deps.ctx) {
      for (const placement of def.interactables) {
        const kind = placement.optional ? deps.interactables.get(placement.kind) : deps.interactables.require(placement.kind);
        if (!kind) {
          console.warn(`[Level] floor "${def.id}": interactable kind "${placement.kind}" (placement "${placement.id}") is not registered; skipped.`);
          continue;
        }
        level.addInteractable(kind.create(placement, deps.ctx, level));
      }
    }

    let walkable = 0;
    for (let i = 0; i < nav.walkable.length; i++) walkable += nav.walkable[i] as number;
    level.stats.colliders = state.world.statics.length;
    level.stats.navCells = nav.walkable.length;
    level.stats.walkableCells = walkable;
    level.stats.mergedParts = state.parts;
    level.stats.buildMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
    return level;
  }

  /** Floor slab, ceiling, outside ground and the walls from the definition. */
  private static buildShell(state: BuildState): void {
    const def = state.def;
    const b = def.bounds;
    const w = b.maxX - b.minX;
    const d = b.maxZ - b.minZ;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const shell = new PropBuilder(state, { kind: 'shell', id: 'shell', x: 0, z: 0 }, 0);
    const margin = 1.2;

    // Floor: a slab so it also blocks light from below; UVs in world metres.
    const floorInfo = state.materials.info(def.surfaces.floor);
    const floor = new THREE.BoxGeometry(w + margin * 2, 0.4, d + margin * 2);
    if (floorInfo.uvScale > 0) worldUvBox(floor, w + margin * 2, 0.4, d + margin * 2, floorInfo.uvScale, 0, 0);
    shell.geometry(def.surfaces.floor, floor, cx, -0.2, cz, { castShadow: false });

    if (def.surfaces.ceiling) {
      shell.box(def.surfaces.ceiling, w + margin * 2, 0.3, d + margin * 2, cx, def.surfaces.ceilingHeight + 0.15, cz);
    }
    if (def.surfaces.outside) {
      shell.plane(def.surfaces.outside, w + 90, d + 90, cx, -0.05, cz, { castShadow: false });
    }
    for (const wall of def.walls) LevelBuilder.buildWall(state, shell, wall);
  }

  private static buildWall(state: BuildState, shell: PropBuilder, wall: WallDef): void {
    const ceiling = state.def.surfaces.ceilingHeight;
    const h = wall.h ?? ceiling;
    const y = wall.y ?? 0;
    const material = wall.material ?? 'marbleWall';
    shell.box(material, wall.w, h, wall.d, wall.x, y + h / 2, wall.z);
    // Full-height walls get a dark base board and a cornice.
    if (y === 0 && h >= ceiling - 0.01 && (wall.material === undefined || wall.material === 'marbleWall')) {
      shell.box('marbleDark', wall.w + 0.07, 0.3, wall.d + 0.07, wall.x, 0.15, wall.z);
      shell.box('plaster', wall.w + 0.14, 0.24, wall.d + 0.14, wall.x, h - 0.12, wall.z);
    }
    const layers = wall.layers ?? LAYERS_SOLID;
    if (layers !== 0) {
      state.world.addBox({ x: wall.x, z: wall.z, w: wall.w, d: wall.d, h, y, layers, tag: wall.tag ?? 'wall', owner: 'shell' });
    }
  }

  private static mergeBuckets(state: BuildState, level: Level, materials: MaterialLibrary): void {
    const meshes: THREE.Mesh[] = [];
    let triangles = 0;
    for (const bucket of state.buckets.values()) {
      if (bucket.geometries.length === 0) continue;
      const merged = BufferGeometryUtils.mergeGeometries(bucket.geometries, false);
      for (const g of bucket.geometries) g.dispose();
      bucket.geometries.length = 0;
      if (!merged) {
        console.warn(`[LevelBuilder] could not merge geometry for material "${bucket.materialId}"`);
        continue;
      }
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      triangles += (merged.index?.count ?? merged.getAttribute('position').count) / 3;
      const info = materials.info(bucket.materialId);
      const mesh = new THREE.Mesh(merged, info.material);
      mesh.name = `static:${bucket.materialId}`;
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      if (info.transparent) mesh.renderOrder = info.unlit ? 3 : 2;
      state.root.add(mesh);
      meshes.push(mesh);
    }
    level.stats.staticMeshes = meshes.length;
    level.stats.triangles = Math.round(triangles);
    level.onDispose(() => {
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        mesh.removeFromParent();
      }
    });
  }
}
