import { BASE_ENEMY_STATS, type EnemyStats, type EnemyTypeDefinition } from '../../src/configs/EnemyDefinition';
import type { FloorDefinition } from '../../src/configs/FloorDefinition';
import type { EnemyHandle, EnemySpawnOptions } from '../../src/core/contracts';
import type { GameEvents } from '../../src/core/EventBus';
import { Game, type GameOptions } from '../../src/core/Game';
import type { GameContext } from '../../src/core/GameContext';
import type { KeyValueStorage } from '../../src/core/SaveSystem';
import { AUDITOR_APPEARANCE } from '../../src/render/CharacterRig';
import { FOUNDATION_PLUGINS, pinFoundationContent } from './_foundation';

/**
 * Shared set-up of the combat / AI / wave tests: a headless game with the foundation's own plugins
 * (named in _foundation.ts, never auto-discovered), the foundation's own content only (the lobby,
 * the thug; see pinFoundationContent) and the foundation flow director pinned to the arcade flow,
 * started on the lobby in ActionMode, with an event log.
 *
 * The lobby is open along z = 0 (x -19..19) and along x = 0 (z -8..11); the tests fight there.
 */
export interface LoggedEvent<K extends keyof GameEvents = keyof GameEvents> {
  name: K;
  tick: number;
  payload: GameEvents[K];
}

export interface Fight {
  game: Game;
  ctx: GameContext;
  log: LoggedEvent[];
  /** Advances exactly n fixed steps. */
  ticks(n: number): number;
  /** Steps until `done()` is true (checked after every step). Returns the steps run, or -1 on timeout. */
  until(done: () => boolean, maxTicks?: number): number;
  /** Logged events with one name, oldest first. */
  events<K extends keyof GameEvents>(name: K): Array<LoggedEvent<K>>;
  last<K extends keyof GameEvents>(name: K): LoggedEvent<K> | undefined;
  clearLog(): void;
  spawn(type: string, x: number, z: number, opts?: EnemySpawnOptions): EnemyHandle;
  /** Puts the hero somewhere, standing still, with the camera behind him. */
  place(x: number, z: number, facing?: number): void;
  dispose(): void;
}

export interface FightOptions extends GameOptions {
  /** Start the floor's waves with the run. Default false. */
  waves?: boolean;
  /** Give the hero the visor at the start of the run. Default true (the director's debug flag). */
  visor?: boolean;
  /** Enemy types registered before the run starts. */
  types?: EnemyTypeDefinition[];
  /** Floors registered before the run starts (see arenaFloor). */
  floors?: FloorDefinition[];
  /** Start a run right away. Default true. */
  start?: boolean;
  floorId?: string;
}

export function createFight(options: FightOptions = {}): Fight {
  const { waves = false, visor = true, types = [], floors = [], start = true, floorId, ...gameOptions } = options;
  const game = new Game({ storage: null, seed: 1, noAutoPlugins: true, plugins: FOUNDATION_PLUGINS, ...gameOptions });
  const ctx = game.ctx;
  // Before boot: the menu backdrop builds the first floor (and plans its waves) during boot.
  pinFoundationContent(ctx);
  game.boot();
  for (const type of types) ctx.registries.enemies.register(type, 'test');
  for (const floor of floors) ctx.registries.floors.register(floor, 'test');
  const log: LoggedEvent[] = [];
  const off = ctx.events.onAny((name, payload) => {
    if (name === 'statsChanged') return;
    log.push({ name, tick: ctx.time.tick, payload } as LoggedEvent);
  });
  ctx.services.flow.startState = 'ActionMode';
  ctx.services.flow.autoStartWaves = waves;
  ctx.services.flow.grantVisorAtStart = visor;
  if (start) ctx.services.flow.startShift(floorId);

  const fight: Fight = {
    game,
    ctx,
    log,
    ticks: (n) => game.simulate(n / 60),
    until(done, maxTicks = 1200) {
      for (let i = 1; i <= maxTicks; i++) {
        if (game.simulate(1 / 60) === 0) return -1;
        if (done()) return i;
      }
      return -1;
    },
    events: <K extends keyof GameEvents>(name: K) => log.filter((e) => e.name === name) as unknown as Array<LoggedEvent<K>>,
    last: <K extends keyof GameEvents>(name: K) => {
      for (let i = log.length - 1; i >= 0; i--) if (log[i]?.name === name) return log[i] as unknown as LoggedEvent<K>;
      return undefined;
    },
    clearLog: () => {
      log.length = 0;
    },
    spawn(type, x, z, opts) {
      const enemy = ctx.services.enemies.spawn(type, x, z, opts);
      if (!enemy) throw new Error(`could not spawn "${type}"`);
      return enemy;
    },
    place(x, z, facing = 0) {
      ctx.player.teleport(x, z, facing);
      ctx.camera.follow(ctx.player, facing);
      ctx.camera.fixedUpdate(0, 0, 0, 0);
    },
    dispose() {
      off();
      game.dispose();
    },
  };
  return fight;
}

/**
 * A synthetic enemy type for tests. By default a punch bag: lots of health, never notices, never
 * moves, never flinches, has no attack. Override whatever the test is about.
 */
export function enemyType(id: string, overrides: Partial<Omit<EnemyTypeDefinition, 'id' | 'stats'>> & { stats?: Partial<EnemyStats> } = {}): EnemyTypeDefinition {
  const { stats, ...rest } = overrides;
  return {
    id,
    nameKey: 'enemies.thug.name',
    baseLevel: 1,
    attacks: [],
    appearance: { ...AUDITOR_APPEARANCE },
    xpReward: 20,
    scoreReward: 100,
    currencyReward: 5,
    ...rest,
    stats: {
      ...BASE_ENEMY_STATS,
      maxHealth: 100000,
      detectionRadius: 0,
      moveSpeed: 0,
      chaseSpeed: 0,
      turnSpeed: 0,
      flinchDuration: 0,
      knockbackResistance: 1,
      ...stats,
    },
  };
}

/** Yaw that looks from one point at another (yaw 0 faces +Z). */
export function yawTo(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.atan2(toX - fromX, toZ - fromZ);
}

/** An in-memory stand-in for localStorage, to carry a save from one game to the next. */
export function memoryStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

/**
 * A copy of a registered floor under another id with its own wave list (and exits), for tests of
 * wave and flow rules. It sorts after the real floors, so "Play" still starts on the lobby.
 */
export function arenaFloor(base: FloorDefinition, id: string, overrides: Partial<Pick<FloorDefinition, 'waves' | 'exits'>>): FloorDefinition {
  return { ...base, ...overrides, id, order: 9999 };
}
