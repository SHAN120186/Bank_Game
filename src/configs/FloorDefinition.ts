import type { RegistryEntry } from '../core/Registry';
import type { Vec2, Vec3 } from '../core/types';
import type { CharacterAppearance } from '../render/CharacterRig';
import type { MaterialId } from '../render/materials';
import type { WaveDefinition } from './WaveDefinition';

/**
 * A floor described purely as data. LevelBuilder turns it into a scene, colliders and a nav grid.
 * Floors register themselves: `src/level/floors/<id>.ts` default-exports a FloorDefinition.
 *
 * Coordinates: metres, X east, Z south, Y up, origin usually at the centre of the floor.
 * Angles: yaw in radians, 0 faces +Z (south), PI faces -Z (north), PI/2 faces +X (east).
 */
export interface FloorBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface FloorEnvironment {
  /** Clear colour (what is seen outside the building). */
  background: number;
  fog?: { color: number; near: number; far: number };
  hemisphere: { sky: number; ground: number; intensity: number };
  ambient?: { color: number; intensity: number };
  /** Directional key light. `direction` points from the scene TOWARDS the sun. */
  sun?: { color: number; intensity: number; direction: Vec3; castShadow?: boolean };
  /** Tone-mapping exposure. Default 1. */
  exposure?: number;
  /** Strength of image-based reflections. Default 0.6. */
  envMapIntensity?: number;
}

export interface FloorSurfaces {
  /** Material of the floor slab that covers the bounds. */
  floor: MaterialId;
  /** Ceiling material; null for an open-air floor (roof). */
  ceiling: MaterialId | null;
  /** Room height in metres (walls default to it, the camera stays below it). */
  ceilingHeight: number;
  /**
   * Height the camera never rises above, metres. Set it just under the lowest thing that hangs
   * over the walkable area (pendant lamps, signs) so the camera never ends up inside one.
   * Default: ceilingHeight - 0.35.
   */
  cameraHeight?: number;
  /** Ground material outside the bounds (seen through doors and windows); null for none. */
  outside?: MaterialId | null;
}

export interface WallDef {
  /** Centre on the floor plane. */
  x: number;
  z: number;
  /** Size along X and along Z. */
  w: number;
  d: number;
  /** Height (default: surfaces.ceilingHeight) and base height (default 0). */
  h?: number;
  y?: number;
  /** Default 'marbleWall'. */
  material?: MaterialId;
  /** CollisionLayer bits. Default LAYERS_SOLID. 0 = decoration without a collider (lintels). */
  layers?: number;
  tag?: string;
}

export interface PropPlacement {
  /** Prop kind id from the prop registry (src/level/props). */
  kind: string;
  /** Optional unique id (needed for doors and anything addressed from code). */
  id?: string;
  x: number;
  z: number;
  /** Base height. Default 0. */
  y?: number;
  /** Yaw in radians. Box colliders are axis-aligned, so use multiples of PI/2 for solid props. */
  rot?: number;
  /** Kind-specific options (see each prop's own params type). */
  params?: Record<string, unknown>;
}

export interface LightDef {
  type: 'point' | 'spot';
  x: number;
  y: number;
  z: number;
  color: number;
  /** Candela. */
  intensity: number;
  /** Cut-off distance in metres (0 = none). */
  distance?: number;
  decay?: number;
  /** Spot only. */
  target?: Vec3;
  angle?: number;
  penumbra?: number;
  /**
   * Real lights are expensive: only the `quality.maxPointLights` lights with the highest priority
   * are switched on. Default 0.
   */
  priority?: number;
}

export interface SpawnPoint {
  id: string;
  x: number;
  z: number;
  facing?: number;
  /** Free-form labels: 'player', 'respawn', 'loot', 'cover', 'ally', ... */
  tags?: string[];
}

export interface PatrolRoute {
  id: string;
  /** True: walk the points in a cycle. False: walk to the end and back. */
  loop: boolean;
  points: Array<{ x: number; z: number; /** Seconds to stand here. */ wait?: number }>;
}

/** A door the robbers come through. Enemies spawn at `outside` and walk to the entry point. */
export interface EnemyEntryDef {
  id: string;
  /** Point just inside the room where an entering enemy starts to act. */
  x: number;
  z: number;
  /** Direction an entering enemy faces. */
  facing: number;
  /** Where the enemy appears before walking in (outside the bounds, behind the door). */
  outside: Vec2;
  /** Id of the door prop to open while enemies come through. */
  doorId?: string;
}

export interface InteractablePlacement {
  /** Unique id on the floor. */
  id: string;
  /** Interactable kind id from the registry (src/level/interactables). */
  kind: string;
  x: number;
  z: number;
  y?: number;
  rot?: number;
  params?: Record<string, unknown>;
  /**
   * True: when the kind is not registered the placement is skipped with a warning instead of
   * failing the floor build. For things another module adds later (a floor may name them already).
   */
  optional?: boolean;
}

export type ColleagueRole = 'teller' | 'guard' | 'manager' | 'barista' | 'clerk' | 'customer';

/** A colleague (potential hostage) and where they are during the routine and the raid. */
export interface HostagePlacement {
  id: string;
  role: ColleagueRole;
  /** Loc key of the colleague's name. */
  nameKey: string;
  /** Routine position (at work). */
  x: number;
  z: number;
  facing: number;
  /** Where they lie down during a raid; defaults to the routine position. */
  cower?: Vec2;
  appearance?: Partial<CharacterAppearance>;
}

/** A hidden ventilation shortcut, only shown through the visor. */
export interface VentRouteDef {
  id: string;
  /** Grates where the hero can enter/leave. */
  entrances: Array<{ id: string; x: number; z: number; facing: number }>;
  /** Polyline of the duct between the entrances (for the AR overlay and the minimap). */
  path: Vec2[];
}

export interface ExitDef {
  id: string;
  kind: 'lift' | 'stairs' | 'door' | 'hatch';
  x: number;
  z: number;
  facing: number;
  /** Floor id it leads to; null = the next floor in play order. */
  toFloor: string | null;
  /** Door prop that opens when the exit unlocks. */
  doorId?: string;
  /** Locked until every wave is cleared. Default true. */
  requiresClear?: boolean;
}

export type MinimapFeatureKind = 'wall' | 'counter' | 'column' | 'door' | 'exit' | 'window' | 'furniture';

export interface MinimapDef {
  /** Closed polygon of the playable area, clockwise or counter-clockwise. */
  outline: Vec2[];
  /** Extra shapes drawn on the map. Box: x, z, w, d. Circle: x, z, r. */
  features?: Array<{ kind: MinimapFeatureKind; x: number; z: number; w?: number; d?: number; r?: number }>;
}

export interface FloorCameraHints {
  /** Slow fly-around used behind the main menu. */
  menuOrbit?: { center: Vec3; radius: number; height: number; speed: number };
  /** Follow distance override for cramped floors. */
  distance?: number;
}

export interface FloorDefinition extends RegistryEntry {
  /** 'lobby' | 'vault' | 'offices' | 'roof' | ... */
  readonly id: string;
  /** Loc key of the floor name. */
  nameKey: string;
  /** Position in the play order (0 = first floor of a day). */
  order: number;
  bounds: FloorBounds;
  surfaces: FloorSurfaces;
  environment: FloorEnvironment;
  walls: WallDef[];
  props: PropPlacement[];
  lights: LightDef[];
  playerSpawn: { x: number; z: number; facing: number };
  spawnPoints: SpawnPoint[];
  patrolRoutes: PatrolRoute[];
  enemyEntries: EnemyEntryDef[];
  interactables: InteractablePlacement[];
  hostages: HostagePlacement[];
  ventRoutes: VentRouteDef[];
  exits: ExitDef[];
  waves: WaveDefinition[];
  minimap: MinimapDef;
  camera?: FloorCameraHints;
  /** Music track id for IAudio.playMusic. */
  music?: string;
}
