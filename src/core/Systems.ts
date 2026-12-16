import type { GameContext } from './GameContext';
import type { Level } from '../level/Level';
import type { Disposer } from './types';

/**
 * A gameplay system: a plain object updated by the game loop. Systems are how new behaviour is
 * added without editing Game.ts - create one in your own file and add it from a plugin:
 *
 *   ctx.systems.add({ id: 'loot', order: SystemOrder.Level + 10, fixedUpdate(dt) { ... } });
 */
export interface GameSystem {
  readonly id: string;
  /** Position in the update order; lower runs first. See SystemOrder. Default SystemOrder.Late. */
  readonly order?: number;
  /** Called once when added (immediately if the game has already booted). */
  init?(ctx: GameContext): void;
  /** One fixed simulation step (dt = 1/60). Only runs in simulated states (BankRoutine, ActionMode). */
  fixedUpdate?(dt: number): void;
  /**
   * Once per rendered frame for visuals. `visualDt` is real seconds, 0 while Paused;
   * `alpha` (0..1) is the interpolation factor between the last two simulation steps.
   */
  frameUpdate?(visualDt: number, alpha: number): void;
  /** A floor finished building; `level` is also available as ctx.level. */
  onFloorLoaded?(level: Level): void;
  /** The floor is about to be disposed: drop every reference into it. */
  onFloorUnloading?(level: Level): void;
  /** Extra JSON-serialisable data for window.__FT__.snapshot().systems[id]. */
  snapshot?(): unknown;
  dispose?(): void;
}

/** Conventional slots in the fixed-step order. Leave gaps so others can slot in between. */
export const SystemOrder = {
  /** Player movement and stats (built in). */
  Player: 100,
  /** Hero attacks. */
  Combat: 200,
  /** Visor energy and toggling. */
  Visor: 250,
  /** Quick-slot gadgets (built in). */
  Gadgets: 300,
  /** Enemy and ally AI. */
  AI: 400,
  /** Projectiles, traps. */
  Projectiles: 500,
  /** Wave spawning. */
  Waves: 550,
  /** Interaction focus and hold (built in). */
  Interaction: 600,
  /** Body separation, triggers, doors and other level dynamics (built in). */
  Level: 700,
  /** Score, karma, flow director. */
  Flow: 800,
  /** Camera rig (built in). */
  Camera: 900,
  Late: 1000,
} as const;

export class SystemManager {
  private list: GameSystem[] = [];
  private ctx: GameContext | null = null;
  private iterating = 0;
  private pendingSort = false;

  /** Called by Game once the context is complete; runs init() of systems added earlier. */
  start(ctx: GameContext): void {
    this.ctx = ctx;
    for (const s of this.list.slice()) this.safe(s, 'init', () => s.init?.(ctx));
  }

  /** Adds (or replaces, by id) a system. Returns a disposer that removes it. */
  add(system: GameSystem): Disposer {
    this.remove(system.id);
    this.list.push(system);
    if (this.iterating > 0) this.pendingSort = true;
    else this.sort();
    if (this.ctx) {
      const ctx = this.ctx;
      this.safe(system, 'init', () => system.init?.(ctx));
      if (ctx.level) {
        const level = ctx.level;
        this.safe(system, 'onFloorLoaded', () => system.onFloorLoaded?.(level));
      }
    }
    return () => this.remove(system.id);
  }

  remove(id: string): boolean {
    const i = this.list.findIndex((s) => s.id === id);
    if (i < 0) return false;
    const [s] = this.list.splice(i, 1);
    if (s) this.safe(s, 'dispose', () => s.dispose?.());
    return true;
  }

  get<T extends GameSystem = GameSystem>(id: string): T | undefined {
    return this.list.find((s) => s.id === id) as T | undefined;
  }

  all(): readonly GameSystem[] {
    return this.list;
  }

  fixedUpdate(dt: number): void {
    this.iterating++;
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const s = list[i] as GameSystem;
      if (!s.fixedUpdate) continue;
      try {
        s.fixedUpdate(dt);
      } catch (error) {
        this.report(s, 'fixedUpdate', error);
      }
    }
    this.endIteration();
  }

  frameUpdate(visualDt: number, alpha: number): void {
    this.iterating++;
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const s = list[i] as GameSystem;
      if (!s.frameUpdate) continue;
      try {
        s.frameUpdate(visualDt, alpha);
      } catch (error) {
        this.report(s, 'frameUpdate', error);
      }
    }
    this.endIteration();
  }

  floorLoaded(level: Level): void {
    for (const s of this.list.slice()) this.safe(s, 'onFloorLoaded', () => s.onFloorLoaded?.(level));
  }

  floorUnloading(level: Level): void {
    for (const s of this.list.slice()) this.safe(s, 'onFloorUnloading', () => s.onFloorUnloading?.(level));
  }

  snapshot(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const s of this.list) {
      if (!s.snapshot) continue;
      try {
        out[s.id] = s.snapshot();
      } catch (error) {
        out[s.id] = { error: String(error) };
      }
    }
    return out;
  }

  dispose(): void {
    for (const s of this.list.slice().reverse()) this.safe(s, 'dispose', () => s.dispose?.());
    this.list = [];
  }

  private endIteration(): void {
    this.iterating--;
    if (this.iterating === 0 && this.pendingSort) {
      this.pendingSort = false;
      this.sort();
    }
  }

  private sort(): void {
    this.list.sort((a, b) => (a.order ?? SystemOrder.Late) - (b.order ?? SystemOrder.Late));
  }

  private safe(system: GameSystem, hook: string, fn: () => void): void {
    try {
      fn();
    } catch (error) {
      this.report(system, hook, error);
    }
  }

  /** A broken system must not take the whole loop down; it is reported once per hook. */
  private readonly reported = new Set<string>();
  private report(system: GameSystem, hook: string, error: unknown): void {
    const key = `${system.id}:${hook}`;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    console.error(`[Systems] "${system.id}".${hook} threw (reported once)`, error);
  }
}

/**
 * A plugin wires a module into the game at boot. Any file named `*.plugin.ts` anywhere under
 * `src/` is discovered automatically; it must `export default` a GamePlugin.
 *
 *   // src/audio/audio.plugin.ts
 *   export default {
 *     id: 'audio',
 *     install(ctx) { ctx.services.provide('audio', new AudioManager(ctx)); },
 *   } satisfies GamePlugin;
 */
export interface GamePlugin {
  readonly id: string;
  /** Install order; lower first. Default 0. */
  readonly order?: number;
  readonly priority?: number;
  /**
   * Called once at boot, after the context (services, player, camera, registries, UI root) exists
   * and before the first state is entered. May return a disposer.
   */
  install(ctx: GameContext): void | Disposer;
  /**
   * Called once after every plugin is installed and before the first screen is shown - the place
   * for work that has to finish first (asking the host for a cloud save, reading its launch data).
   * May return a promise: the entry point waits for all of them (`await game.prepare()`), but
   * never longer than the prepare timeout (2.5 s by default), and a failure is logged and
   * skipped - the game always starts. When the game is booted without `prepare()` (headless
   * tests), the hook still runs before the first screen; a promise it returns is then not waited
   * for. Nothing here may assume a network.
   */
  prepare?(ctx: GameContext): void | Promise<void>;
}
