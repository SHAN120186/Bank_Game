import type { FloorDefinition } from '../configs/FloorDefinition';
import { CollisionLayer } from './CollisionWorld';
import type { Level } from './Level';

/**
 * Checks a built floor for data mistakes that would otherwise show up as broken gameplay:
 * unknown ids, spawn points inside furniture, unreachable patrol points and exits.
 *
 * Rules: spawn points, patrol points, enemy entries, exits and vent entrances must be walkable nav
 * cells reachable from the player spawn; colleagues (and their cower points) must stand clear of
 * colliders with a reachable walkable cell within 2 m; interactables need such a cell within 2 m.
 * Waves must name existing entries and patrol routes and, when `options.enemyTypes` is given
 * (pass ctx.registries.enemies), registered enemy types.
 * Returns human-readable problems (empty = fine). The unit tests run it for every floor.
 */
export interface ValidateLevelOptions {
  /** The known enemy type ids (anything with has(id): a Registry, a Set). Omit to skip the check. */
  enemyTypes?: { has(id: string): boolean };
}

export function validateLevel(level: Level, options: ValidateLevelOptions = {}): string[] {
  const def: FloorDefinition = level.def;
  const problems: string[] = [];
  const nav = level.nav;
  const world = level.collision;
  const b = def.bounds;
  const say = (text: string): void => {
    problems.push(`[${def.id}] ${text}`);
  };
  const inBounds = (x: number, z: number): boolean => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
  const fmt = (x: number, z: number): string => `(${x}, ${z})`;
  const start = def.playerSpawn;

  const unique = (what: string, ids: string[]): void => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) say(`duplicate ${what} id "${id}"`);
      seen.add(id);
    }
  };
  unique('spawn point', def.spawnPoints.map((s) => s.id));
  unique('patrol route', def.patrolRoutes.map((s) => s.id));
  unique('enemy entry', def.enemyEntries.map((s) => s.id));
  unique('interactable', def.interactables.map((s) => s.id));
  unique('hostage', def.hostages.map((s) => s.id));
  unique('exit', def.exits.map((s) => s.id));
  unique('wave', def.waves.map((s) => s.id));
  unique('prop', def.props.filter((p) => p.id !== undefined).map((p) => p.id as string));

  /** The point must be a walkable nav cell that can be reached from the player spawn. */
  const reachable = (what: string, x: number, z: number): void => {
    if (!inBounds(x, z)) return say(`${what} ${fmt(x, z)} is outside the floor bounds`);
    if (!nav.isWalkable(x, z)) return say(`${what} ${fmt(x, z)} is not walkable (inside or too close to an obstacle)`);
    if (!nav.findPath(start.x, start.z, x, z)) say(`${what} ${fmt(x, z)} cannot be reached from the player spawn`);
  };

  if (!inBounds(start.x, start.z) || !nav.isWalkable(start.x, start.z)) say(`playerSpawn ${fmt(start.x, start.z)} is not walkable`);
  if (world.circleBlocked(start.x, start.z, 0.38, CollisionLayer.Move | CollisionLayer.PlayerBlock)) say('playerSpawn overlaps a collider');

  for (const s of def.spawnPoints) reachable(`spawn point "${s.id}"`, s.x, s.z);
  for (const route of def.patrolRoutes) {
    if (route.points.length < 2) say(`patrol route "${route.id}" needs at least two points`);
    route.points.forEach((pt, i) => reachable(`patrol route "${route.id}" point ${i}`, pt.x, pt.z));
  }
  for (const e of def.enemyEntries) {
    reachable(`enemy entry "${e.id}"`, e.x, e.z);
    if (inBounds(e.outside.x, e.outside.z)) say(`enemy entry "${e.id}": the outside point must lie outside the floor bounds`);
    if (e.doorId && !level.getDoor(e.doorId)) say(`enemy entry "${e.id}" refers to the unknown door "${e.doorId}"`);
  }
  /**
   * A place where a colleague stands (possibly in a nook behind a counter that is too narrow for
   * the nav grid): not inside furniture, with a reachable walkable cell close by for the hero.
   */
  const standable = (what: string, x: number, z: number): void => {
    if (!inBounds(x, z)) return say(`${what} ${fmt(x, z)} is outside the floor bounds`);
    if (world.circleBlocked(x, z, 0.3, CollisionLayer.Move)) return say(`${what} ${fmt(x, z)} is inside an obstacle`);
    const p = nav.nearestWalkable(x, z, 2);
    if (!p) say(`${what} ${fmt(x, z)} has no walkable spot within 2 m`);
    else if (!nav.findPath(start.x, start.z, p.x, p.z)) say(`${what} ${fmt(x, z)} cannot be reached from the player spawn`);
  };
  for (const h of def.hostages) {
    standable(`hostage "${h.id}"`, h.x, h.z);
    if (h.cower) standable(`hostage "${h.id}" cower point`, h.cower.x, h.cower.z);
  }
  for (const exit of def.exits) {
    reachable(`exit "${exit.id}"`, exit.x, exit.z);
    if (exit.doorId && !level.getDoor(exit.doorId)) say(`exit "${exit.id}" refers to the unknown door "${exit.doorId}"`);
  }
  for (const vent of def.ventRoutes) {
    if (vent.entrances.length < 2) say(`vent route "${vent.id}" needs at least two entrances`);
    for (const e of vent.entrances) reachable(`vent entrance "${e.id}"`, e.x, e.z);
  }
  for (const it of def.interactables) {
    // An optional placement is left out while its kind is not registered; that is not a defect.
    if (!it.optional && level.interactables.length > 0 && !level.getInteractable(it.id)) say(`interactable "${it.id}" was not created`);
    // Somewhere within reach of the interaction point the hero must be able to stand.
    const p = nav.nearestWalkable(it.x, it.z, 2);
    if (!p) say(`interactable "${it.id}" ${fmt(it.x, it.z)} has no walkable spot within 2 m`);
    else if (!nav.findPath(start.x, start.z, p.x, p.z)) say(`interactable "${it.id}" cannot be reached from the player spawn`);
  }

  const entries = new Set(def.enemyEntries.map((e) => e.id));
  const routes = new Set(def.patrolRoutes.map((r) => r.id));
  for (const wave of def.waves) {
    if (wave.groups.length === 0) say(`wave "${wave.id}" has no groups`);
    for (const g of wave.groups) {
      if (g.entry !== 'any' && !entries.has(g.entry)) say(`wave "${wave.id}" uses the unknown entry "${g.entry}"`);
      if (g.patrolRoute && !routes.has(g.patrolRoute)) say(`wave "${wave.id}" uses the unknown patrol route "${g.patrolRoute}"`);
      if (!(g.count > 0)) say(`wave "${wave.id}" has a group of "${g.enemyType}" with count ${g.count}`);
      if (options.enemyTypes && !options.enemyTypes.has(g.enemyType)) say(`wave "${wave.id}" uses the unknown enemy type "${g.enemyType}"`);
    }
  }
  if (def.waves.length > 0 && def.enemyEntries.length === 0) say('has waves but no enemy entries');
  if (def.minimap.outline.length < 3) say('minimap outline needs at least three points');
  return problems;
}
