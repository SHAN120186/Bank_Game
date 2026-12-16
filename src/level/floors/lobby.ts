import type { FloorDefinition, PropPlacement } from '../../configs/FloorDefinition';
import { PALETTE } from '../../render/materials';

/**
 * 1F - the operations hall of Meridian Bank. 40 x 28 m, 7 m high.
 *
 *            north wall: emblem, filing cabinets
 *   staff aisle ....................................... staff door (east)
 *   ====== six teller counters with glass (z = -9) ======
 *   benches |  col    col  | queue lane |  col    col  | consultant desks
 *   coffee  |      writing stand   rug   writing stand | lift (east, exit)
 *   corner  |  col    col  |            |  col    col  | seating
 *   south wall: three tall windows - main entrance - three tall windows
 *
 * The robbers come through the main entrance (south) and the staff door (north-east); the lift on
 * the east wall leads on. The sun stands in the south-west, so daylight falls through the south
 * windows towards the counters.
 */
const HALF_PI = Math.PI / 2;
const NORTH = Math.PI; // facing -Z
const SOUTH = 0; // facing +Z
const EAST = HALF_PI; // facing +X
const WEST = -HALF_PI; // facing -X

const prop = (kind: string, x: number, z: number, rot = 0, params?: Record<string, unknown>, id?: string, y?: number): PropPlacement => {
  const placement: PropPlacement = { kind, x, z, rot };
  if (params) placement.params = params;
  if (id) placement.id = id;
  if (y !== undefined) placement.y = y;
  return placement;
};

const COLUMN_X = [-13, -5, 5, 13];
const COLUMN_Z = [-2.5, 6.5];
const COUNTER_X = [-10, -6, -2, 2, 6, 10];
const COUNTER_Z = -9;
const WINDOW_X = [-16.5, -11.5, -6.5, 6.5, 11.5, 16.5];

const props: PropPlacement[] = [
  // ---- openings in the outer walls ----
  ...WINDOW_X.map((x) => prop('windowTall', x, 14.3, NORTH, { width: 3.4, height: 4.8, sill: 0.9 })),
  prop('doorEntrance', 0, 14.3, NORTH, { width: 5.4, height: 3.2, passage: 2.4, transom: 1.3 }, 'door-main'),
  prop('doorEntrance', 20.3, -10.5, WEST, { width: 3, height: 2.6, passage: 2.1, transom: 0 }, 'door-staff'),
  prop('liftDoor', 20.3, 2, WEST, { width: 3.6, doorWidth: 2.2, height: 2.7 }, 'lift-east'),

  // ---- structure ----
  ...COLUMN_X.flatMap((x) => COLUMN_Z.map((z) => prop('column', x, z))),
  ...COLUMN_Z.map((z) => prop('ceilingBeam', 0, z, 0, { length: 40, width: 0.9, drop: 0.5 })),
  ...COLUMN_X.map((x) => prop('ceilingBeam', x, 0, HALF_PI, { length: 28, width: 0.9, drop: 0.5 })),
  ...[-13, 13].map((x) => prop('pilaster', x, -14, SOUTH)),
  ...COLUMN_Z.map((z) => prop('pilaster', -20, z, EAST)),
  ...COLUMN_Z.map((z) => prop('pilaster', 20, z, WEST)),
  ...[-14, -9, -3.75, 3.75, 9, 14].map((x) => prop('pilaster', x, 14, NORTH)),

  // ---- teller line ----
  ...COUNTER_X.map((x, i) => prop('tellerCounter', x, COUNTER_Z, SOUTH, { width: 4, open: i !== 5 }, `counter-${i + 1}`)),
  ...COUNTER_X.map((x) => prop('chair', x - 0.9, -10.15, SOUTH, { style: 'office', leather: 'green' })),
  ...[-8.2, 0, 8.2].map((x) => prop('cabinetWall', x, -14, SOUTH, { width: 7.6, height: 2.1 })),
  prop('bankEmblem', 0, -14, SOUTH, { size: 2.2 }, 'emblem', 4.95),
  prop('wallClock', 0, 14, NORTH, { size: 1.1 }, 'clock', 5.95),

  // ---- the hall ----
  prop('rug', 0, 3.5, 0, { width: 4.6, depth: 17, color: 'green' }),
  prop('queueLine', -2.6, -5.4, HALF_PI, { length: 4, posts: 3 }),
  prop('queueLine', 2.6, -5.4, HALF_PI, { length: 4, posts: 3 }),
  prop('writingStand', -9, 2, 0),
  prop('writingStand', 9, 2, 0),

  // ---- west side: waiting area and the coffee corner ----
  prop('rug', -16.4, -7.75, 0, { width: 5.4, depth: 6.4, color: 'burgundy' }),
  prop('bench', -19.3, -9.5, EAST, { width: 2.4, leather: 'brown' }),
  prop('bench', -19.3, -6, EAST, { width: 2.4, leather: 'brown' }),
  prop('bench', -15.3, -7.75, EAST, { width: 3, back: false, leather: 'brown' }),
  prop('plant', -19.2, -13.2, 0, { height: 2 }),
  prop('plant', -19.25, -4.1, 0.6, { height: 1.6, pot: 'brass' }),
  prop('coffeeCorner', -18.7, 3.6, EAST, { width: 4.2, stools: 2 }, 'coffee-corner'),
  prop('pendantLamp', -18.3, 2.6, 0, { drop: 3.7, size: 0.6, intensity: 16, priority: 1, pool: 1.4 }),
  prop('pendantLamp', -18.3, 4.6, 0, { drop: 3.7, size: 0.6, intensity: 16, priority: 1, pool: 1.4 }),
  prop('plant', -19.2, 8.2, 1.2, { height: 1.9 }),
  prop('bench', -16.5, 13.2, NORTH, { width: 2.6, leather: 'green' }),
  prop('bench', -11.5, 13.2, NORTH, { width: 2.6, leather: 'green' }),
  prop('plant', -19.2, 13.2, 2.1, { height: 2.1, pot: 'terracotta' }),
  prop('ventGrate', -20, -12.2, EAST, undefined, 'vent-west'),

  // ---- east side: consultants, lift, seating ----
  prop('rug', 15.9, -4.6, 0, { width: 6.2, depth: 7, color: 'burgundy' }),
  prop('desk', 16.2, -6.6, WEST, undefined, 'desk-1'),
  prop('chair', 17.25, -6.6, WEST, { style: 'office', leather: 'green' }),
  prop('chair', 14.95, -7.1, EAST, { style: 'visitor', leather: 'brown' }),
  prop('chair', 14.95, -6.1, EAST, { style: 'visitor', leather: 'brown' }),
  prop('desk', 16.2, -2.6, WEST, undefined, 'desk-2'),
  prop('chair', 17.25, -2.6, WEST, { style: 'office', leather: 'green' }),
  prop('chair', 14.95, -3.1, EAST, { style: 'visitor', leather: 'brown' }),
  prop('chair', 14.95, -2.1, EAST, { style: 'visitor', leather: 'brown' }),
  prop('plant', 19.25, -0.6, 0.3, { height: 1.8, pot: 'brass' }),
  prop('plant', 19.25, 4.6, 1.7, { height: 1.8, pot: 'brass' }),
  prop('rug', 15.5, 9.8, 0, { width: 6.4, depth: 4.6, color: 'green' }),
  prop('bench', 15.5, 9.8, SOUTH, { width: 3, back: false, leather: 'green' }),
  prop('bench', 11.5, 13.2, NORTH, { width: 2.6, leather: 'green' }),
  prop('bench', 16.5, 13.2, NORTH, { width: 2.6, leather: 'green' }),
  prop('plant', 19.2, 13.2, 0.9, { height: 2.1, pot: 'terracotta' }),
  prop('plant', 19.2, -13.2, 2.4, { height: 2 }),
  prop('ventGrate', 20, 11.2, WEST, undefined, 'vent-east'),

  // ---- by the entrance ----
  prop('plant', -3.75, 13.15, 0.4, { height: 1.9, pot: 'ceramic' }),
  prop('plant', 3.75, 13.15, 2.2, { height: 1.9, pot: 'ceramic' }),

  // ---- lamps: the nave first in the light budget, then the aisles, then the counters ----
  ...[-6, 2, 10].map((z, i) => prop('pendantLamp', 0, z, 0, { drop: 1.35, size: 1.15, intensity: 70, priority: 10 - i })),
  ...[-9, 9].flatMap((x) => [-6, 2, 10].map((z, i) => prop('pendantLamp', x, z, 0, { drop: 1.35, intensity: 55, priority: 6 - i }))),
  ...[-16.5, 16.5].flatMap((x) => [-8, 9.5].map((z) => prop('pendantLamp', x, z, 0, { drop: 1.35, intensity: 45, priority: 2 }))),
  ...[-8, 0, 8].map((x) => prop('pendantLamp', x, -11.6, 0, { drop: 1.7, style: 'globe', size: 0.9, intensity: 34, priority: 3, pool: 0 })),
];

const lobby: FloorDefinition = {
  id: 'lobby',
  nameKey: 'lobby.name',
  order: 0,
  bounds: { minX: -20, maxX: 20, minZ: -14, maxZ: 14 },
  // cameraHeight: the nave lamps hang down to 5.1 m; the camera stays clear of them.
  surfaces: { floor: 'marbleFloor', ceiling: 'ceiling', ceilingHeight: 7, cameraHeight: 4.8, outside: 'outdoorGround' },
  environment: {
    background: 0xfbeed3,
    hemisphere: { sky: 0xfff3dc, ground: 0xb9a583, intensity: 1.0 },
    ambient: { color: 0xfff1dd, intensity: 0.16 },
    sun: { color: 0xffe3b4, intensity: 2.5, direction: { x: -0.38, y: 0.62, z: 0.69 }, castShadow: true },
    // Under 1: the hall is cream on cream, and at full exposure sunlit marble loses its tile pattern.
    exposure: 0.84,
    envMapIntensity: 0.55,
  },
  walls: [
    { x: 0, z: -14.3, w: 41.2, d: 0.6 },
    { x: -20.3, z: 0, w: 0.6, d: 28 },
    // East wall with gaps for the staff door (z -12..-9) and the lift (z 0.2..3.8).
    { x: 20.3, z: -13, w: 0.6, d: 2 },
    { x: 20.3, z: -4.4, w: 0.6, d: 9.2 },
    { x: 20.3, z: 8.9, w: 0.6, d: 10.2 },
    // South wall: piers between the windows and beside the entrance.
    ...[3.75, 9, 14, 19.4].flatMap((x, i) => {
      const w = [2.1, 1.6, 1.6, 2.4][i] as number;
      return [
        { x, z: 14.3, w, d: 0.6 },
        { x: -x, z: 14.3, w, d: 0.6 },
      ];
    }),
  ],
  props,
  lights: [],
  playerSpawn: { x: 0, z: -1.5, facing: SOUTH },
  spawnPoints: [
    { id: 'teller-desk', x: -2, z: -10.05, facing: SOUTH, tags: ['player', 'routine'] },
    { id: 'hall-centre', x: 0, z: 2, facing: SOUTH, tags: ['respawn'] },
    // Anchors for the routine intro (read them with level.spawnPointsWithTag): where the visor case
    // waits behind the teller line, and the spot in the hall where the robbery begins.
    { id: 'visor-case', x: 2.4, z: -11.4, facing: SOUTH, tags: ['visor-pickup'] },
    { id: 'robbery-trigger', x: 0, z: -4.5, facing: SOUTH, tags: ['routine-trigger'] },
    { id: 'cover-nw', x: -13, z: -4, facing: SOUTH, tags: ['cover'] },
    { id: 'cover-n-w', x: -5, z: -4, facing: SOUTH, tags: ['cover'] },
    { id: 'cover-n-e', x: 5, z: -4, facing: SOUTH, tags: ['cover'] },
    { id: 'cover-ne', x: 13, z: -4, facing: SOUTH, tags: ['cover'] },
    { id: 'cover-s-w', x: -5, z: 5, facing: SOUTH, tags: ['cover'] },
    { id: 'cover-s-e', x: 5, z: 5, facing: SOUTH, tags: ['cover'] },
    { id: 'loot-stand-w', x: -9, z: 3.6, tags: ['loot'] },
    { id: 'loot-stand-e', x: 9, z: 3.6, tags: ['loot'] },
    { id: 'loot-west', x: -16, z: 0, tags: ['loot'] },
    { id: 'loot-east', x: 16, z: 6.6, tags: ['loot'] },
    { id: 'loot-queue', x: 0, z: -7.4, tags: ['loot'] },
    { id: 'ally-w', x: -6, z: -11.6, facing: SOUTH, tags: ['ally'] },
    { id: 'ally-e', x: 6, z: -11.6, facing: SOUTH, tags: ['ally'] },
  ],
  patrolRoutes: [
    {
      id: 'nave-loop',
      loop: true,
      points: [
        { x: -11, z: 9.5, wait: 1 },
        { x: 11, z: 9.5 },
        { x: 11, z: -0.5, wait: 1 },
        { x: -11, z: -0.5 },
      ],
    },
    { id: 'counter-front-west', loop: false, points: [{ x: -12, z: -6.2, wait: 1.5 }, { x: -4.4, z: -6.2, wait: 1.5 }] },
    { id: 'counter-front-east', loop: false, points: [{ x: 4.4, z: -6.2, wait: 1.5 }, { x: 12, z: -6.2, wait: 1.5 }] },
    { id: 'entrance-watch', loop: false, points: [{ x: -6, z: 11.4, wait: 2 }, { x: 6, z: 11.4, wait: 2 }] },
    { id: 'staff-aisle', loop: false, points: [{ x: -11, z: -11.8, wait: 1 }, { x: 11, z: -11.8, wait: 1 }] },
  ],
  enemyEntries: [
    { id: 'main-door', x: 0, z: 11.6, facing: NORTH, outside: { x: 0, z: 18.4 }, doorId: 'door-main' },
    { id: 'staff-door', x: 17.4, z: -10.5, facing: WEST, outside: { x: 23.8, z: -10.5 }, doorId: 'door-staff' },
  ],
  interactables: [
    { id: 'coffee-lobby', kind: 'coffee-machine', x: -18.1, z: 4.6, y: 1.4 },
    { id: 'lift-east', kind: 'exit-lift', x: 19.7, z: 2, y: 1.2, params: { exitId: 'lift-east' } },
  ],
  hostages: [
    {
      id: 'dana',
      role: 'teller',
      nameKey: 'lobby.colleague.dana',
      x: -6,
      z: -10.05,
      facing: SOUTH,
      cower: { x: -6, z: -11.3 },
      appearance: { hair: { color: PALETTE.hairBlond, style: 'bun' }, top: 0xf2efe8, skin: PALETTE.skinLight },
    },
    {
      id: 'timur',
      role: 'teller',
      nameKey: 'lobby.colleague.timur',
      x: 6,
      z: -10.05,
      facing: SOUTH,
      cower: { x: 6, z: -11.3 },
      appearance: { hair: { color: PALETTE.hairDark, style: 'short' }, top: 0xdfe8f2, build: 'average', height: 1.8, tie: PALETTE.meridianGreen },
    },
    {
      id: 'nilufar',
      role: 'manager',
      nameKey: 'lobby.colleague.nilufar',
      x: 17.4,
      z: -4.9,
      facing: WEST,
      cower: { x: 18.7, z: -4.9 },
      appearance: { outfit: 'suit', top: PALETTE.meridianGreenDark, bottom: PALETTE.trousersCharcoal, hair: { color: PALETTE.hairDark, style: 'long' } },
    },
    {
      id: 'oleg',
      role: 'guard',
      nameKey: 'lobby.colleague.oleg',
      x: 5.6,
      z: 11.2,
      facing: NORTH,
      cower: { x: 7.4, z: 12.6 },
      appearance: { build: 'heavy', height: 1.86, top: 0x2b3a4a, bottom: PALETTE.trousersCharcoal, hair: { color: PALETTE.hairGrey, style: 'short' }, cap: 0x1d2733 },
    },
    {
      id: 'sevara',
      role: 'barista',
      nameKey: 'lobby.colleague.sevara',
      x: -18.95,
      z: 3.6,
      facing: EAST,
      appearance: { top: PALETTE.meridianGreen, hair: { color: PALETTE.hairBrown, style: 'bun' }, skin: PALETTE.skinTan },
    },
  ],
  ventRoutes: [
    {
      id: 'vent-north',
      entrances: [
        { id: 'vent-west', x: -19.3, z: -12.2, facing: EAST },
        { id: 'vent-east', x: 19.3, z: 11.2, facing: WEST },
      ],
      path: [
        { x: -19.8, z: -12.2 },
        { x: -19.8, z: -13.8 },
        { x: 19.8, z: -13.8 },
        { x: 19.8, z: 11.2 },
      ],
    },
  ],
  exits: [{ id: 'lift-east', kind: 'lift', x: 19.1, z: 2, facing: WEST, toFloor: null, doorId: 'lift-east', requiresClear: true }],
  waves: [
    {
      id: 'lobby-scouts',
      startDelay: 2.5,
      announceKey: 'lobby.wave.scouts',
      groups: [{ enemyType: 'thug', count: 3, entry: 'main-door', interval: 0.9 }],
      reward: { xp: 60, currency: 20 },
    },
    {
      id: 'lobby-main',
      startDelay: 4,
      announceKey: 'lobby.wave.main',
      maxAlive: 6,
      groups: [
        { enemyType: 'thug', count: 4, entry: 'main-door', interval: 0.8 },
        { enemyType: 'gunner', count: 2, entry: 'staff-door', delay: 3, interval: 1.2 },
      ],
      reward: { xp: 120, currency: 40 },
    },
    {
      id: 'lobby-sweep',
      startDelay: 5,
      announceKey: 'lobby.wave.sweep',
      maxAlive: 6,
      groups: [
        { enemyType: 'thug', count: 3, entry: 'any', interval: 0.8 },
        { enemyType: 'gunner', count: 2, entry: 'main-door', delay: 2, interval: 1.2 },
        { enemyType: 'brute', count: 1, entry: 'main-door', delay: 6, levelBonus: 1 },
      ],
      reward: { xp: 200, currency: 70 },
    },
  ],
  minimap: {
    outline: [
      { x: -20, z: -14 },
      { x: 20, z: -14 },
      { x: 20, z: 14 },
      { x: -20, z: 14 },
    ],
    features: [
      { kind: 'counter', x: 0, z: COUNTER_Z, w: 24, d: 1 },
      ...COLUMN_X.flatMap((x) => COLUMN_Z.map((z) => ({ kind: 'column' as const, x, z, r: 0.67 }))),
      { kind: 'furniture', x: -9, z: 2, w: 2.1, d: 0.9 },
      { kind: 'furniture', x: 9, z: 2, w: 2.1, d: 0.9 },
      { kind: 'furniture', x: -18.5, z: 3.6, w: 2.6, d: 4.2 },
      { kind: 'furniture', x: 16.2, z: -6.6, w: 0.9, d: 1.9 },
      { kind: 'furniture', x: 16.2, z: -2.6, w: 0.9, d: 1.9 },
      { kind: 'door', x: 0, z: 14, w: 2.4, d: 0.5 },
      { kind: 'door', x: 20, z: -10.5, w: 0.5, d: 2.1 },
      { kind: 'exit', x: 20, z: 2, w: 0.5, d: 2.2 },
      ...WINDOW_X.map((x) => ({ kind: 'window' as const, x, z: 14, w: 3.4, d: 0.3 })),
    ],
  },
  camera: { menuOrbit: { center: { x: 0, y: 1.9, z: 1 }, radius: 5.2, height: 2.8, speed: 0.045 } },
  music: 'lobby',
};

export default lobby;
