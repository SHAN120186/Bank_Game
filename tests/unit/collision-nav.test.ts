import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/Rng';
import {
  CollisionLayer,
  CollisionWorld,
  LAYERS_GLASS,
  LAYERS_LOW,
  LAYERS_SOLID,
  createMoveResult,
  createRayHit,
} from '../../src/level/CollisionWorld';
import { NavGrid } from '../../src/level/NavGrid';

describe('CollisionWorld', () => {
  it('stops a body at a box and slides along it', () => {
    const world = new CollisionWorld();
    world.addBox({ x: 0, z: 3, w: 10, d: 1 });
    const body = world.addBody({ x: 0, z: 0, radius: 0.4 });
    const res = world.moveBody(body, 0, 5, createMoveResult());
    expect(res.blocked).toBe(true);
    expect(res.nz).toBeCloseTo(-1, 6);
    expect(body.z).toBeCloseTo(2.5 - 0.4, 3);
    const slide = world.moveBody(body, 2, 1, createMoveResult());
    expect(slide.blocked).toBe(true);
    expect(body.x).toBeCloseTo(2, 3);
    expect(body.z).toBeCloseTo(2.1, 3);
  });

  it('does not tunnel through a thin wall on a long move', () => {
    const world = new CollisionWorld();
    world.addBox({ x: 0, z: 2, w: 10, d: 0.1 });
    const body = world.addBody({ x: 0, z: 0, radius: 0.38 });
    world.moveBody(body, 0, 40);
    expect(body.z).toBeLessThan(1.95);
  });

  it('pushes out of circles (columns) radially', () => {
    const world = new CollisionWorld();
    const col = world.addCircle({ x: 0, z: 0, r: 1 });
    expect(col.shape).toBe('circle');
    const body = world.addBody({ x: 3, z: 0.2, radius: 0.5 });
    world.moveBody(body, -3, 0);
    expect(Math.hypot(body.x, body.z)).toBeGreaterThanOrEqual(1.5 - 1e-6);
    expect(world.circleBlocked(0.5, 0.5, 0.3)).toBe(true);
    expect(world.circleBlocked(3, 3, 0.3)).toBe(false);
    col.enabled = false;
    expect(world.circleBlocked(0.5, 0.5, 0.3)).toBe(false);
  });

  it('layers: bodies only collide with what they opt into', () => {
    const world = new CollisionWorld();
    world.addBox({ x: 0, z: 2, w: 10, d: 0.5, layers: CollisionLayer.PlayerBlock });
    const robber = world.addBody({ x: -2, z: 0, radius: 0.4 });
    const hero = world.addBody({ x: 2, z: 0, radius: 0.4, collidesWith: CollisionLayer.Move | CollisionLayer.PlayerBlock });
    world.moveBody(robber, 0, 4);
    world.moveBody(hero, 0, 4);
    expect(robber.z).toBeCloseTo(4, 6);
    expect(hero.z).toBeLessThan(1.4);
    expect(LAYERS_SOLID & CollisionLayer.Sight).toBeTruthy();
    expect(LAYERS_LOW & CollisionLayer.Sight).toBe(0);
    expect(LAYERS_LOW & CollisionLayer.Camera).toBe(0);
    expect(LAYERS_GLASS & CollisionLayer.Projectile).toBeTruthy();
    expect(LAYERS_GLASS & CollisionLayer.Sight).toBe(0);
  });

  it('raycasts on the plane and in 3D', () => {
    const world = new CollisionWorld();
    world.addBox({ x: 5, z: 0, w: 2, d: 2, h: 1.1, layers: LAYERS_LOW | CollisionLayer.Camera });
    const wall = world.addBox({ x: 10, z: 0, w: 1, d: 6, tag: 'wall' });
    const hit = createRayHit();
    expect(world.raycast(0, 0, 1, 0, 50, CollisionLayer.Move, hit)).toBe(true);
    expect(hit.distance).toBeCloseTo(4, 6);
    expect(hit.nx).toBeCloseTo(-1, 6);
    expect(world.raycast(0, 0, 1, 0, 3, CollisionLayer.Move, hit)).toBe(false);
    // The low box does not block sight; the wall does.
    expect(world.raycast(0, 0, 1, 0, 50, CollisionLayer.Sight, hit)).toBe(true);
    expect(hit.distance).toBeCloseTo(9.5, 6);
    expect(hit.collider).toBe(wall);
    expect(world.hasLineOfSight(0, 0, 8, 0)).toBe(true);
    expect(world.hasLineOfSight(0, 0, 12, 0)).toBe(false);
    expect(world.segmentClear(0, 0, 3.5, 0, CollisionLayer.Move)).toBe(true);
    expect(world.segmentClear(0, 0, 3.5, 0, CollisionLayer.Move, 0.6)).toBe(false);
    // A camera ray passing above the 1.1 m box misses it, one at knee height hits it.
    expect(world.raycast3(0, 2, 0, 1, 0, 0, 8, CollisionLayer.Camera, hit)).toBe(false);
    expect(world.raycast3(0, 0.5, 0, 1, 0, 0, 8, CollisionLayer.Camera, hit)).toBe(true);
    expect(hit.distance).toBeCloseTo(4, 6);
  });

  it('separates overlapping bodies by pushability', () => {
    const world = new CollisionWorld();
    const a = world.addBody({ x: 0, z: 0, radius: 0.5, pushability: 0 });
    const b = world.addBody({ x: 0.4, z: 0, radius: 0.5 });
    world.separateBodies();
    expect(a.x).toBe(0);
    expect(b.x).toBeCloseTo(1, 6);
    const found = world.bodiesInCircle(0, 0, 0.6, [], a);
    expect(found).toEqual([b]);
    world.removeBody(b);
    expect(world.bodies).toHaveLength(1);
  });

  it('triggers fire enter / stay / exit for opted-in bodies', () => {
    const world = new CollisionWorld();
    const log: string[] = [];
    world.addTrigger({ id: 'zone', x: 5, z: 0, w: 2, d: 2, onEnter: () => log.push('enter'), onExit: () => log.push('exit'), onStay: () => log.push('stay') });
    let onceHits = 0;
    world.addTrigger({ id: 'once', x: 5, z: 0, r: 1, once: true, onEnter: () => onceHits++ });
    const hero = world.addBody({ x: 0, z: 0, radius: 0.4, activatesTriggers: true });
    const other = world.addBody({ x: 5, z: 0, radius: 0.4 });
    world.updateTriggers(1 / 60);
    expect(log).toEqual([]);
    hero.x = 5;
    world.updateTriggers(1 / 60);
    world.updateTriggers(1 / 60);
    hero.x = 0;
    world.updateTriggers(1 / 60);
    hero.x = 5;
    world.updateTriggers(1 / 60);
    expect(log).toEqual(['enter', 'stay', 'exit', 'enter']);
    expect(onceHits).toBe(1);
    expect(world.triggers.map((t) => t.id)).toEqual(['zone']);
    expect(other.activatesTriggers).toBe(false);
  });
});

describe('NavGrid', () => {
  const room = (): CollisionWorld => {
    const world = new CollisionWorld();
    // 20 x 20 room with a wall across the middle that leaves a gap at the east end.
    world.addBox({ x: -2, z: 0, w: 16, d: 1 });
    return world;
  };
  const bounds = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 };

  it('marks cells near obstacles as blocked', () => {
    const nav = NavGrid.fromWorld(room(), bounds);
    expect(nav.cols).toBe(40);
    expect(nav.rows).toBe(40);
    expect(nav.isWalkable(0, -5)).toBe(true);
    expect(nav.isWalkable(0, 0)).toBe(false);
    expect(nav.isWalkable(0, 0.8)).toBe(false);
    expect(nav.isWalkable(8, 0)).toBe(true);
    expect(nav.isWalkable(50, 0)).toBe(false);
    const p = nav.nearestWalkable(0, 0);
    expect(p).not.toBeNull();
    expect(nav.isWalkable(p!.x, p!.z)).toBe(true);
  });

  it('finds a path around the wall and keeps clear of it', () => {
    const world = room();
    const nav = NavGrid.fromWorld(world, bounds);
    const path = nav.findPath(-5, -5, -5, 5);
    expect(path).not.toBeNull();
    const pts = path!.points;
    expect(pts.length).toBeGreaterThanOrEqual(2);
    const last = pts[pts.length - 1]!;
    expect(Math.hypot(last.x + 5, last.z - 5)).toBeLessThan(0.6);
    // It has to go through the gap east of x = 6.
    expect(Math.max(...pts.map((q) => q.x))).toBeGreaterThan(6);
    // Much longer than the straight 10 m, shorter than a silly detour.
    expect(path!.length).toBeGreaterThan(22);
    expect(path!.length).toBeLessThan(32);
    // Every leg is collision-free for an agent of the baked radius.
    let px = -5;
    let pz = -5;
    for (const q of pts) {
      expect(world.segmentClear(px, pz, q.x, q.z, CollisionLayer.Nav, nav.agentRadius - 0.07)).toBe(true);
      px = q.x;
      pz = q.z;
    }
    // A straight line is a single leg.
    const straight = nav.findPath(-5, -5, 5, -5);
    expect(straight!.points).toHaveLength(1);
    expect(straight!.length).toBeCloseTo(10, 0);
    expect(nav.segmentWalkable(-5, -5, 5, -5)).toBe(true);
    expect(nav.segmentWalkable(-5, -5, -5, 5)).toBe(false);
  });

  it('returns null when the goal is sealed off, and follows rebuilds', () => {
    const world = room();
    const plug = world.addBox({ x: 8, z: 0, w: 4, d: 1 });
    const nav = NavGrid.fromWorld(world, bounds);
    expect(nav.findPath(-5, -5, -5, 5)).toBeNull();
    plug.enabled = false;
    nav.rebuild(world, 5, 10, -2, 2);
    expect(nav.findPath(-5, -5, -5, 5)).not.toBeNull();
  });

  it('reuses the output path and picks random walkable points deterministically', () => {
    const nav = NavGrid.fromWorld(room(), bounds);
    const out = { points: [], length: 0 };
    const a = nav.findPath(-5, -5, 5, -5, out);
    expect(a).toBe(out);
    const rngA = new Rng(3);
    const rngB = new Rng(3);
    const pa = nav.randomWalkable(rngA);
    const pb = nav.randomWalkable(rngB);
    expect(pa).toEqual(pb);
    expect(nav.isWalkable(pa!.x, pa!.z)).toBe(true);
  });
});
