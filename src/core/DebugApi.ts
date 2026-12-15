import type { EnemySpawnOptions } from './contracts';
import type { Game } from './Game';
import { isGameState, type GameState } from './GameStateManager';
import { BUTTON_ACTIONS, isButtonAction, type AxisAction, type ButtonAction } from './Input';
import { isLang } from './Loc';
import type { QualityPreset } from './SaveSystem';
import type { Lang, Vec3 } from './types';

export const DEBUG_API_VERSION = '1.0.0';

/** JSON-serialisable picture of the game, returned by `__FT__.snapshot()`. */
export interface FTSnapshot {
  version: string;
  ready: boolean;
  tick: number;
  simTime: number;
  realTime: number;
  frame: number;
  state: GameState;
  previousState: GameState | null;
  /** True when the realtime loop is paused with __FT__.pause(). */
  realtimePaused: boolean;
  lang: Lang;
  quality: QualityPreset | null;
  rng: { seed: number; state: number };
  floor: {
    id: string;
    stats: Record<string, number>;
    doors: Record<string, { open: boolean; openness: number; locked: boolean }>;
    interactables: string[];
    bodies: number;
  } | null;
  player: {
    x: number;
    z: number;
    facing: number;
    vx: number;
    vz: number;
    speed: number;
    moveState: string;
    health: number;
    maxHealth: number;
    stamina: number;
    maxStamina: number;
    visorEnergy: number;
    maxVisorEnergy: number;
    isVisorActive: boolean;
    level: number;
    totalXp: number;
    xpIntoLevel: number;
    xpForNextLevel: number;
    alive: boolean;
    isSprinting: boolean;
    isDashing: boolean;
    isInvulnerable: boolean;
    dashCooldownLeft: number;
    touchingWall: boolean;
    comboCount: number;
    isAttacking: boolean;
    action: string | null;
    inventory: Record<string, number>;
    modifiers: Array<{ id: string; stat: string; op: string; value: number; remaining: number }>;
  };
  camera: { position: Vec3; target: Vec3; yaw: number; pitch: number; distance: number; mode: string };
  enemies: Array<{ id: number; type: string; x: number; z: number; health: number; maxHealth: number; level: number; aiState: string; knockedOut: boolean }>;
  waves: { active: boolean; waveIndex: number; waveCount: number; remaining: number };
  run: Record<string, unknown>;
  interaction: unknown;
  ui: { screens: string[]; hud: string | null } | null;
  input: { device: string; held: string[]; move: { x: number; y: number } };
  render: { calls: number; triangles: number; geometries: number; textures: number; width: number; height: number; pixelRatio: number } | null;
  /** GameSystem.snapshot() results keyed by system id. */
  systems: Record<string, unknown>;
  /** ctx.debug.snapshotProviders results keyed by provider name. */
  extra: Record<string, unknown>;
}

/**
 * `window.__FT__`: the debug / test API. It always exists (installed before the game boots);
 * `ready` turns true when the game has booted. End-to-end tests drive the game only through this
 * object plus real clicks on menus.
 */
export interface FTDebugApi {
  readonly version: string;
  /** True once the game has booted and the main menu is up. */
  readonly ready: boolean;
  /** Message of a fatal boot error, otherwise null. */
  readonly error: string | null;
  /** JSON snapshot of the game state. */
  snapshot(): FTSnapshot;
  /** Stops feeding real time into the simulation (rendering continues). */
  pause(): void;
  resume(): void;
  readonly paused: boolean;
  /** Advances the simulation synchronously by `seconds` (no rendering). Returns the steps run. */
  step(seconds: number): number;
  /** Advances by exactly n fixed steps of 1/60 s. */
  stepTicks(n: number): number;
  /** Input by action name. `press` = one tap, `hold` = down until `release`. */
  press(action: ButtonAction): void;
  hold(action: ButtonAction): void;
  release(action: ButtonAction): void;
  releaseAll(): void;
  /** 'move': x = right, y = forward (-1..1), stays until changed. 'look': radians per second. */
  setAxis(axis: AxisAction, x: number, y: number): void;
  /** One-shot camera turn in radians (x = right, y = up). */
  look(dx: number, dy: number): void;
  /** Names of all button actions. */
  readonly actions: readonly string[];
  teleport(x: number, z: number, facing?: number): void;
  /** Spawns an enemy of a registered type; position defaults to 4 m in front of the hero. Returns its id or null. */
  spawnEnemy(type: string, x?: number, z?: number, opts?: EnemySpawnOptions): number | null;
  grantXp(amount: number): void;
  grantItem(itemId: string, amount?: number): number;
  /** Sets health / stamina / visor energy directly (clamped). */
  setVitals(v: { health?: number; stamina?: number; visorEnergy?: number }): void;
  /** Jumps to a game state by name. */
  setState(state: GameState): void;
  /** Loads a floor and starts playing it (default state: ActionMode). */
  gotoFloor(floorId: string, state?: 'ActionMode' | 'BankRoutine'): void;
  /** Same as pressing Play. */
  startRun(floorId?: string): void;
  setSeed(seed: number | string): void;
  setQuality(preset: QualityPreset): void;
  setLanguage(lang: Lang): void;
  /** Fixed debug camera; `followCamera` returns to the gameplay camera. */
  setCamera(position: Vec3, lookAt: Vec3): void;
  followCamera(yaw?: number, pitch?: number, distance?: number): void;
  /** Turns the per-frame render call off/on (speeds up scripted runs on software GL). */
  setRenderEnabled(enabled: boolean): void;
  /** Renders one frame right now. */
  render(): void;
  /** Runs a command registered in ctx.debug.commands. */
  run(command: string, ...args: unknown[]): unknown;
  /** Names of registered commands, floors, enemy types and game states. */
  list(): { commands: string[]; floors: string[]; enemies: string[]; states: string[]; screens: string[] };
  /** Event names published since the last clear (newest last, capped at 500). */
  events(clear?: boolean): Array<{ name: string; tick: number }>;
  /** The live GameContext (not serialisable; for interactive debugging). */
  readonly ctx: unknown;
}

interface Slot {
  game: Game | null;
  error: string | null;
  log: Array<{ name: string; tick: number }>;
}

const round = (v: number): number => Math.round(v * 1000) / 1000;

function buildSnapshot(game: Game): FTSnapshot {
  const ctx = game.ctx;
  const p = ctx.player;
  const s = p.stats;
  const c = p.controller;
  const level = ctx.level;
  const info = ctx.render?.renderer.info;
  const size = ctx.render?.size;
  const doors: Record<string, { open: boolean; openness: number; locked: boolean }> = {};
  if (level) for (const [id, d] of level.doors) doors[id] = { open: d.isOpen, openness: round(d.openness), locked: d.locked };
  const extra: Record<string, unknown> = {};
  for (const [name, provider] of ctx.debug.snapshotProviders) {
    try {
      extra[name] = provider();
    } catch (error) {
      extra[name] = { error: String(error) };
    }
  }
  const waves = ctx.services.waves;
  return {
    version: DEBUG_API_VERSION,
    ready: true,
    tick: ctx.time.tick,
    simTime: round(ctx.time.simTime),
    realTime: round(ctx.time.realTime),
    frame: ctx.time.frame,
    state: ctx.state.current,
    previousState: ctx.state.previous,
    realtimePaused: game.realtimePaused,
    lang: ctx.loc.lang,
    quality: ctx.render?.quality.preset ?? null,
    rng: { seed: ctx.rng.seed, state: ctx.rng.getState() },
    floor: level
      ? {
          id: level.id,
          stats: { ...level.stats },
          doors,
          interactables: level.interactables.map((i) => i.id),
          bodies: level.collision.bodies.length,
        }
      : null,
    player: {
      x: round(p.position.x),
      z: round(p.position.z),
      facing: round(p.facing),
      vx: round(c.velocity.x),
      vz: round(c.velocity.z),
      speed: round(c.speed),
      moveState: c.moveState,
      health: round(s.health),
      maxHealth: round(s.maxHealth),
      stamina: round(s.stamina),
      maxStamina: round(s.maxStamina),
      visorEnergy: round(s.visorEnergy),
      maxVisorEnergy: round(s.maxVisorEnergy),
      isVisorActive: s.isVisorActive,
      level: s.level,
      totalXp: s.totalXp,
      xpIntoLevel: s.xpIntoLevel,
      xpForNextLevel: s.xpForNextLevel,
      alive: p.alive,
      isSprinting: c.isSprinting,
      isDashing: c.isDashing,
      isInvulnerable: c.isInvulnerable,
      dashCooldownLeft: round(c.dashCooldownLeft),
      touchingWall: c.touchingWall,
      comboCount: p.combat.comboCount,
      isAttacking: p.combat.isAttacking,
      action: p.currentAction,
      inventory: p.inventory.toJSON(),
      modifiers: s.listModifiers().map((m) => ({ id: m.id, stat: m.stat, op: m.op, value: m.value, remaining: Number.isFinite(m.remaining) ? round(m.remaining) : -1 })),
    },
    camera: ctx.camera.describe(),
    enemies: ctx.services.enemies.enemies.map((e) => ({
      id: e.id,
      type: e.type,
      x: round(e.position.x),
      z: round(e.position.z),
      health: round(e.health),
      maxHealth: round(e.maxHealth),
      level: e.level,
      aiState: e.aiState,
      knockedOut: e.knockedOut,
    })),
    waves: { active: waves.active, waveIndex: waves.waveIndex, waveCount: waves.waveCount, remaining: waves.remaining },
    run: { ...ctx.run },
    interaction: ctx.interaction.snapshot(),
    ui: ctx.ui ? { screens: [...ctx.ui.openScreens], hud: ctx.ui.hudMode } : null,
    input: {
      device: ctx.input.lastDevice,
      held: BUTTON_ACTIONS.filter((a) => ctx.input.isDown(a)),
      move: { x: round(ctx.input.move.x), y: round(ctx.input.move.y) },
    },
    render: info && size ? { calls: info.render.calls, triangles: info.render.triangles, geometries: info.memory.geometries, textures: info.memory.textures, ...size } : null,
    systems: ctx.systems.snapshot(),
    extra,
  };
}

/**
 * Creates `window.__FT__` (or attaches it to any object). Call before the game exists; hand the
 * game over with the returned `attach`, or report a boot failure with `fail`.
 */
export function installDebugApi(target: object): { api: FTDebugApi; attach(game: Game): void; fail(error: unknown): void } {
  const slot: Slot = { game: null, error: null, log: [] };
  const need = (): Game => {
    if (!slot.game) throw new Error(slot.error ? `Free Teller failed to start: ${slot.error}` : 'Free Teller is not ready yet (wait for __FT__.ready)');
    return slot.game;
  };
  const action = (a: ButtonAction): ButtonAction => {
    if (!isButtonAction(a)) throw new Error(`Unknown action "${String(a)}". Known: ${BUTTON_ACTIONS.join(', ')}`);
    return a;
  };

  const api: FTDebugApi = {
    version: DEBUG_API_VERSION,
    get ready(): boolean {
      return slot.game !== null;
    },
    get error(): string | null {
      return slot.error;
    },
    snapshot: () => buildSnapshot(need()),
    pause: () => need().setRealtimePaused(true),
    resume: () => need().setRealtimePaused(false),
    get paused(): boolean {
      return slot.game?.realtimePaused ?? false;
    },
    step: (seconds) => need().simulate(seconds),
    stepTicks: (n) => need().simulate(Math.max(0, Math.round(n)) / 60),
    press: (a) => need().scripted.press(action(a)),
    hold: (a) => need().scripted.hold(action(a)),
    release: (a) => need().scripted.release(action(a)),
    releaseAll: () => need().scripted.releaseAll(),
    setAxis: (axis, x, y) => need().scripted.setAxis(axis, x, y),
    look: (dx, dy) => need().scripted.addLook(dx, dy),
    actions: BUTTON_ACTIONS,
    teleport: (x, z, facing) => {
      const g = need();
      g.ctx.player.teleport(x, z, facing);
      g.ctx.camera.snap();
    },
    spawnEnemy: (type, x, z, opts) => {
      const ctx = need().ctx;
      const p = ctx.player;
      const sx = x ?? p.position.x + Math.sin(p.facing) * 4;
      const sz = z ?? p.position.z + Math.cos(p.facing) * 4;
      return ctx.services.enemies.spawn(type, sx, sz, opts)?.id ?? null;
    },
    grantXp: (amount) => {
      const stats = need().ctx.player.stats;
      stats.addXp(amount, 'debug', true);
      stats.flush();
    },
    grantItem: (itemId, amount = 1) => need().ctx.player.inventory.add(itemId, amount),
    setVitals: (v) => {
      const stats = need().ctx.player.stats;
      if (v.health !== undefined) {
        if (v.health < stats.health) stats.damage(stats.health - v.health);
        else stats.heal(v.health - stats.health);
      }
      if (v.stamina !== undefined) {
        if (v.stamina < stats.stamina) stats.drainStamina(stats.stamina - v.stamina);
        else stats.restoreStamina(v.stamina - stats.stamina);
      }
      if (v.visorEnergy !== undefined) {
        if (v.visorEnergy < stats.visorEnergy) stats.drainVisorEnergy(stats.visorEnergy - v.visorEnergy);
        else stats.restoreVisorEnergy(v.visorEnergy - stats.visorEnergy);
      }
      stats.flush();
    },
    setState: (state) => {
      if (!isGameState(state)) throw new Error(`Unknown game state "${String(state)}"`);
      need().forceState(state);
    },
    gotoFloor: (floorId, state = 'ActionMode') => {
      const g = need();
      g.loadFloor(floorId);
      g.startRun({ floorId, state });
    },
    startRun: (floorId) => need().startRun({ floorId, newGame: true }),
    setSeed: (seed) => need().ctx.rng.reseed(seed),
    setQuality: (preset) => need().ctx.settings.set('quality', preset),
    setLanguage: (lang) => {
      if (!isLang(lang)) throw new Error(`Unknown language "${String(lang)}"`);
      need().ctx.settings.set('lang', lang);
    },
    setCamera: (position, lookAt) => need().ctx.camera.setFixed(position, lookAt),
    followCamera: (yaw, pitch, distance) => {
      const ctx = need().ctx;
      ctx.camera.follow(ctx.player, yaw);
      if (pitch !== undefined) ctx.camera.pitch = pitch;
      if (distance !== undefined) ctx.camera.distance = distance;
      ctx.camera.fixedUpdate(0, 0, 0, 0);
    },
    setRenderEnabled: (enabled) => need().setRenderEnabled(enabled),
    render: () => need().renderNow(),
    run: (command, ...args) => {
      const fn = need().ctx.debug.commands.get(command);
      if (!fn) throw new Error(`Unknown debug command "${command}"`);
      return fn(...args);
    },
    list: () => {
      const ctx = need().ctx;
      return {
        commands: [...ctx.debug.commands.keys()],
        floors: ctx.registries.floors.ids(),
        enemies: ctx.registries.enemies.ids(),
        states: ['MainMenu', 'BankRoutine', 'ActionMode', 'UpgradeHub', 'Paused', 'GameOver', 'MissionSummary', 'Victory'],
        screens: ctx.registries.screens.ids(),
      };
    },
    events: (clear = false) => {
      const copy = slot.log.slice();
      if (clear) slot.log.length = 0;
      return copy;
    },
    get ctx(): unknown {
      return slot.game?.ctx ?? null;
    },
  };

  try {
    Object.defineProperty(target, '__FT__', { value: api, configurable: true, enumerable: false, writable: false });
  } catch {
    (target as { __FT__?: FTDebugApi }).__FT__ = api;
  }

  return {
    api,
    attach(game: Game): void {
      slot.game = game;
      slot.error = null;
      game.ctx.events.onAny((name) => {
        // statsChanged fires almost every step; it would drown everything else.
        if (name === 'statsChanged') return;
        slot.log.push({ name, tick: game.ctx.time.tick });
        if (slot.log.length > 500) slot.log.splice(0, slot.log.length - 500);
      });
    },
    fail(error: unknown): void {
      slot.error = error instanceof Error ? error.message : String(error);
    },
  };
}

declare global {
  interface Window {
    __FT__: FTDebugApi;
  }
}
