import * as THREE from 'three';
import { GAME_BALANCE } from '../configs/GameBalanceConfig';
import { PLAYER_CONFIG } from '../configs/PlayerConfig';
import { InteractionSystem } from '../level/InteractionSystem';
import type { Level } from '../level/Level';
import { LevelBuilder } from '../level/LevelBuilder';
import { GadgetSystem } from '../player/GadgetSystem';
import { Player } from '../player/Player';
import { UpgradeManager } from '../player/UpgradeManager';
import { CameraRig } from '../render/CameraRig';
import { CharacterFactory } from '../render/CharacterRig';
import { LightRig } from '../render/Lighting';
import { MaterialLibrary } from '../render/materials';
import { cheaperPreset, QualityGovernor } from '../render/QualityGovernor';
import { QUALITY_PRESETS, RenderSystem, type QualitySettings } from '../render/Renderer';
import { TweenRunner } from '../render/Tween';
import { UIRoot } from '../ui/UIRoot';
import { NullFlowDirector, type EnemyHandle } from './contracts';
import { DamageSystem } from './Damage';
import { EventBus } from './EventBus';
import './events';
import { Services, type GameContext, type GameTime, type IGame, type RunState, type StartRunOptions } from './GameContext';
import { GameStateManager, SIMULATED_STATES, type GameState } from './GameStateManager';
import { InputManager } from './Input';
import { GamepadSource } from './input/GamepadSource';
import { SaveLeaderboard } from './Leaderboard';
import { KeyboardMouseSource } from './input/KeyboardMouseSource';
import { ScriptedSource } from './input/ScriptedSource';
import { TouchSource } from './input/TouchSource';
import { Loc } from './Loc';
import { FIXED_DT, FixedLoop } from './Loop';
import { WebPlatform, type HapticKind } from './platform';
import { createRegistries, discoverPlugins, registerLocales } from './registries';
import { Rng } from './Rng';
import {
  LocalStorageSaveSystem,
  safeLocalStorage,
  type ISaveSystem,
  type KeyValueStorage,
  type QualityPreset,
  type SaveAdoptResult,
  type SettingsData,
} from './SaveSystem';
import { Settings } from './Settings';
import { SystemManager, SystemOrder, type GamePlugin } from './Systems';
import type { Disposer, Lang } from './types';

export interface GameOptions {
  /** Canvas to render into. Omit (or null) for a headless game: no renderer, no UI, no DOM. */
  canvas?: HTMLCanvasElement | null;
  /** Container of the DOM overlay. Ignored in headless mode. */
  uiRoot?: HTMLElement | null;
  /** Save backend. Default: a LocalStorageSaveSystem on window.localStorage (memory fallback). */
  save?: ISaveSystem;
  /** Storage for the default save system; null = memory only. */
  storage?: KeyValueStorage | null;
  /** Seed of the gameplay RNG. Default 'free-teller'. */
  seed?: number | string;
  /** Overrides the saved quality setting. */
  quality?: QualityPreset | 'auto';
  /** Overrides the saved language. */
  lang?: Lang;
  /** Extra plugins installed after the auto-discovered ones. */
  plugins?: GamePlugin[];
  /** Skip `*.plugin.ts` auto-discovery (unit tests of the bare foundation). Default false. */
  noAutoPlugins?: boolean;
}

export interface PrepareOptions {
  /** Longest wait for the plugins' prepare() promises, real milliseconds. Default 2500. */
  timeoutMs?: number;
}

/** Default of PrepareOptions.timeoutMs. */
export const PREPARE_TIMEOUT_MS = 2500;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * The orchestrator (TZ GameManager): builds the GameContext, owns the main loop and the floor
 * life cycle. Everything else reaches it through `ctx.game` (IGame).
 */
export class Game implements IGame {
  readonly ctx: GameContext;
  /** Input source driven by code (debug API, tests, tutorials). */
  readonly scripted = new ScriptedSource();
  private readonly loop: FixedLoop;
  private readonly time: GameTime;
  private readonly disposers: Disposer[] = [];
  private readonly extraPlugins: GamePlugin[];
  private readonly focusScratch: EnemyHandle[] = [];
  private readonly autoPlugins: boolean;
  private timer: THREE.Timer | null = null;
  private booted = false;
  private wired = false;
  private prepared = false;
  private plugins: GamePlugin[] = [];
  /** The browser tab is hidden / the host deactivated the app (see setAppActive). */
  private docHidden = false;
  private hostInactive = false;
  private running = false;
  private _realtimePaused = false;
  /** False once a simulation step has run on the loaded floor (then a new run rebuilds it). */
  private levelPristine = false;
  private renderEnabled = true;
  /** Steps the preset down while the quality setting is 'auto' and the frame rate stays low. */
  private readonly governor = new QualityGovernor();
  private autoQuality = false;
  private nextId = 2;
  private fatal = false;

  constructor(options: GameOptions = {}) {
    const canvas = options.canvas ?? null;
    const events = new EventBus();
    const save = options.save ?? new LocalStorageSaveSystem(options.storage === undefined ? safeLocalStorage() : options.storage);
    save.load();
    const settings = new Settings(save, events);
    const registries = createRegistries();
    settings.useDescriptors(registries.settings);
    if (options.lang) save.data.settings.lang = options.lang;

    const loc = new Loc(events, { lang: settings.get('lang') });
    registerLocales(loc);
    const input = new InputManager(events);
    input.addSource(this.scripted);
    if (canvas) {
      input.addSource(new KeyboardMouseSource());
      input.addSource(new GamepadSource());
      input.addSource(new TouchSource());
      input.attach(canvas);
    }

    let render: RenderSystem | null = null;
    if (canvas) {
      // An explicit option (URL parameter, tests) wins for this session without touching the save.
      const wanted = options.quality ?? settings.get('quality');
      this.autoQuality = wanted === 'auto';
      render = new RenderSystem({ canvas, events, preset: wanted === 'auto' ? RenderSystem.detectPreset() : wanted });
    }
    const scene = new THREE.Scene();
    const lights = new LightRig(scene, render?.renderer ?? null);
    lights.setQuality(render?.quality ?? QUALITY_PRESETS.medium);
    const camera = new CameraRig(render?.aspect ?? 16 / 9);

    this.time = { tick: 0, simTime: 0, fixedDt: FIXED_DT, frameDt: 0, realTime: 0, alpha: 1, frame: 0 };
    // Fields that other modules merge into RunState are initialised by their plugin's install().
    const run = { day: 1, floorId: null, karmaMultiplier: 1, score: 0, floorTime: 0, floorIndex: 0 } as RunState;

    const ctx = {
      events,
      input,
      loc,
      rng: new Rng(options.seed ?? 'free-teller'),
      save,
      settings,
      config: { player: PLAYER_CONFIG, balance: GAME_BALANCE },
      registries,
      state: new GameStateManager(events),
      time: this.time,
      services: new Services(),
      systems: new SystemManager(),
      damage: new DamageSystem(events),
      tweens: new TweenRunner(),
      scene,
      materials: new MaterialLibrary(),
      characters: new CharacterFactory(),
      lights,
      camera,
      render,
      ui: null,
      run,
      debug: { snapshotProviders: new Map(), commands: new Map(), bareFloors: false },
      game: this,
      level: null,
      nextEntityId: () => this.nextId++,
    } as unknown as Mutable<GameContext>;
    this.ctx = ctx;

    // These need the context itself.
    ctx.player = new Player(ctx);
    ctx.interaction = new InteractionSystem();
    ctx.gadgets = new GadgetSystem();
    ctx.upgrades = new UpgradeManager(ctx);
    if (canvas && options.uiRoot) ctx.ui = new UIRoot(options.uiRoot, ctx);
    // Until a flow director is installed the menu buttons start runs directly.
    ctx.services.provide('flow', new NullFlowDirector(this));
    ctx.services.provide('leaderboard', new SaveLeaderboard(save, events, () => ctx.services.platform.displayName));
    if (canvas) ctx.services.provide('platform', new WebPlatform(canvas.ownerDocument.defaultView));
    ctx.debug.snapshotProviders.set('platform', () => {
      const p = ctx.services.platform;
      return { id: p.id, touchPrimary: p.isTouchPrimary, displayName: p.displayName, safeArea: { ...p.safeArea }, appActive: this.appActive, saveRevision: ctx.save.data.revision };
    });

    // Up to ten steps per frame: the simulation keeps real-time speed down to 6 fps (a step costs
    // far less than a frame), below that it slows down instead of spiralling.
    this.loop = new FixedLoop({ step: (dt) => this.tick(dt), maxStepsPerAdvance: 10 });
    this.extraPlugins = options.plugins ?? [];
    this.autoPlugins = !options.noAutoPlugins;
    this.addBuiltInSystems();
  }

  // ---- boot --------------------------------------------------------------------------------------

  /**
   * Boot runs in three steps:
   *   1. the plugins are installed (their services and systems exist from here on);
   *   2. every plugin's prepare() runs - `await game.prepare()` waits for the promises they return;
   *   3. boot(): systems start, the saved profile is applied, the UI starts, the main menu opens
   *      over the first floor, and the platform is told the game is ready.
   * boot() does steps 1 and 2 itself when they have not happened yet (without waiting for
   * promises), so `new Game(...).boot()` stays a complete synchronous start.
   */
  async prepare(options: PrepareOptions = {}): Promise<void> {
    this.wire();
    if (this.prepared) return;
    const pending = this.runPrepareHooks();
    if (pending.length === 0) return;
    const timeoutMs = Math.max(0, options.timeoutMs ?? PREPARE_TIMEOUT_MS);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    const outcome = await Promise.race([Promise.all(pending).then(() => 'done' as const), timeout]);
    if (timer !== undefined) clearTimeout(timer);
    if (outcome === 'timeout') console.warn(`[Game] plugins were still preparing after ${timeoutMs} ms; starting without waiting for them`);
  }

  /**
   * Installs plugins (unless prepare() already did), starts the systems and the UI, applies the
   * saved profile and enters the main menu with the first floor as a backdrop. Call once.
   */
  boot(): void {
    if (this.booted) return;
    this.wire();
    if (!this.prepared) this.runPrepareHooks();
    this.booted = true;
    const ctx = this.ctx;

    ctx.systems.start(ctx);
    this.applyProfile();
    ctx.ui?.start();

    const doc = ctx.render?.canvas.ownerDocument;
    if (doc) {
      const onVisibility = (): void => {
        this.docHidden = doc.hidden;
        this.refreshAppActive();
      };
      doc.addEventListener('visibilitychange', onVisibility);
      this.disposers.push(() => doc.removeEventListener('visibilitychange', onVisibility));
    }
    this.disposers.push(
      ctx.events.on('gameStateChanged', ({ from, to }) => {
        this.loop.resetAccumulator();
        ctx.services.audio.setPaused(to === 'Paused' || !this.appActive);
        // Between menus and play no press carries over (see InputManager.clearPresses).
        const playing = (s: GameState | null): boolean => s !== null && SIMULATED_STATES.includes(s);
        if (!(playing(from) && playing(to))) ctx.input.clearPresses();
      }),
    );
    this.wireHaptics();

    ctx.state.start('MainMenu');
    this.showMenuBackdrop();
    try {
      ctx.services.platform.ready();
    } catch (error) {
      console.warn('[Game] platform.ready() threw', error);
    }
  }

  /** Step 1 of boot: listeners of the game itself, plugins, saved settings. Runs once. */
  private wire(): void {
    if (this.wired) return;
    this.wired = true;
    const ctx = this.ctx;

    this.disposers.push(
      ctx.events.on('settingsChanged', ({ key }) => this.applySetting(key)),
      ctx.events.on('qualityChanged', ({ quality }) => this.applyQuality(quality)),
      ctx.events.on('viewportResized', ({ width, height }) => ctx.camera.setAspect(width / Math.max(1, height))),
      ctx.events.on('playerLevelUp', () => this.persistProfile()),
    );
    this.applySetting('lang');

    const plugins: GamePlugin[] = [...(this.autoPlugins ? discoverPlugins() : []), ...this.extraPlugins];
    plugins.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    this.plugins = plugins;
    for (const plugin of plugins) {
      try {
        const dispose = plugin.install(ctx);
        if (typeof dispose === 'function') this.disposers.push(dispose);
      } catch (error) {
        console.error(`[Game] plugin "${plugin.id}" failed to install`, error);
      }
    }

    // After the plugins, so the services they provided (audio, visor FX, platform) receive the saved settings.
    this.applySetting('reduceFlashing');
    this.applySetting('masterVolume');
    this.applySetting('musicVolume');
    this.applySetting('sfxVolume');
    this.applySetting('lookSensitivity');
    this.applySetting('haptics');
    // The platform may know better than the browser's media queries (an embedded web view on a phone).
    if (ctx.services.platform.isTouchPrimary) ctx.input.setDevice('touch');
  }

  /** Step 2 of boot: calls every plugin's prepare() once, in plugin order. Returns the promises still running. */
  private runPrepareHooks(): Array<Promise<void>> {
    this.prepared = true;
    const pending: Array<Promise<void>> = [];
    for (const plugin of this.plugins) {
      if (!plugin.prepare) continue;
      const failed = (error: unknown): void => console.warn(`[Game] plugin "${plugin.id}" failed to prepare; starting without it`, error);
      try {
        const result = plugin.prepare(this.ctx);
        if (result && typeof result.then === 'function') pending.push(result.then(undefined, failed));
      } catch (error) {
        failed(error);
      }
    }
    return pending;
  }

  /** Starts the realtime loop (no-op in headless mode). */
  start(): void {
    const render = this.ctx.render;
    if (!render || this.running) return;
    this.running = true;
    const timer = new THREE.Timer();
    timer.connect(render.canvas.ownerDocument);
    this.timer = timer;
    render.renderer.setAnimationLoop(() => {
      timer.update();
      // A long stall (tab switch, debugger) must not turn into a burst of simulation.
      this.frame(Math.min(timer.getDelta(), 0.25));
    });
  }

  stop(): void {
    this.running = false;
    this.ctx.render?.renderer.setAnimationLoop(null);
    this.timer?.dispose();
    this.timer = null;
  }

  // ---- IGame -------------------------------------------------------------------------------------

  get realtimePaused(): boolean {
    return this._realtimePaused;
  }

  setRealtimePaused(paused: boolean): void {
    this._realtimePaused = paused;
    this.loop.resetAccumulator();
  }

  /** Debug: skip the render call of each frame (the simulation and UI keep running). */
  setRenderEnabled(enabled: boolean): void {
    this.renderEnabled = enabled;
  }

  loadFloor(floorId: string): Level {
    const ctx = this.ctx;
    const def = ctx.registries.floors.require(floorId);
    this.unloadFloor();
    const quality = ctx.render?.quality ?? QUALITY_PRESETS.medium;
    const level = LevelBuilder.build(def, {
      materials: ctx.materials,
      props: ctx.registries.props,
      interactables: ctx.registries.interactables,
      quality,
      ctx,
    });
    ctx.scene.add(level.root);
    ctx.level = level;
    ctx.lights.applyEnvironment(def.environment, def.bounds, def.surfaces.ceilingHeight);
    ctx.lights.setFloorLights(level.lights);
    ctx.camera.setWorld(level.collision, def.surfaces.ceilingHeight, def.surfaces.cameraHeight);
    ctx.player.spawn(level, def.playerSpawn.x, def.playerSpawn.z, def.playerSpawn.facing);
    ctx.run.floorId = floorId;
    ctx.run.floorTime = 0;
    this.levelPristine = true;
    ctx.systems.floorLoaded(level);
    ctx.events.emit('floorLoaded', { floorId, level, buildMs: level.stats.buildMs });
    // Shaders of the whole floor are compiled here, behind the menu or the transition screen,
    // not when the camera first turns towards a material in the middle of a fight.
    ctx.render?.prewarm(ctx.scene, ctx.camera.camera);
    this.governor.reset();
    return level;
  }

  unloadFloor(): void {
    const ctx = this.ctx;
    const level = ctx.level;
    if (!level) return;
    ctx.systems.floorUnloading(level);
    ctx.events.emit('floorUnloading', { floorId: level.id });
    ctx.services.waves.reset();
    ctx.services.enemies.clear();
    ctx.services.projectiles.clear();
    ctx.services.arMarkers.clear();
    ctx.services.vfx.clear();
    ctx.tweens.clear();
    ctx.player.despawn();
    ctx.lights.clearFloorLights();
    ctx.camera.setWorld(null);
    level.dispose();
    ctx.level = null;
    ctx.run.floorId = null;
  }

  startRun(options: StartRunOptions = {}): void {
    const ctx = this.ctx;
    const order = ctx.registries.floors.all();
    const floorId = options.floorId ?? order[0]?.id;
    if (!floorId) throw new Error('[Game] no floors are registered');
    const def = ctx.registries.floors.require(floorId);
    const newGame = options.newGame ?? false;
    // A press that started this run (Enter / A on "Play") must not also act inside it.
    ctx.input.clearPresses();
    if (!ctx.level || ctx.level.id !== floorId || !this.levelPristine) this.loadFloor(floorId);
    if (newGame) {
      ctx.run.score = 0;
      ctx.run.karmaMultiplier = ctx.config.balance.karmaMin;
      ctx.run.day = 1;
    }
    if (options.day !== undefined) ctx.run.day = Math.max(1, Math.floor(options.day));
    ctx.run.floorId = floorId;
    ctx.run.floorIndex = Math.max(0, order.findIndex((f) => f.id === floorId));
    ctx.run.floorTime = 0;
    ctx.player.revive(options.keepVitals === true);
    if (!options.keepGadgets) ctx.gadgets.resetForRun();
    ctx.player.teleport(def.playerSpawn.x, def.playerSpawn.z, def.playerSpawn.facing);
    ctx.player.rig.root.visible = true;
    ctx.camera.distance = def.camera?.distance ?? ctx.camera.config.distance;
    ctx.camera.pitch = ctx.camera.config.pitch;
    ctx.camera.follow(ctx.player, def.playerSpawn.facing);
    ctx.camera.fixedUpdate(0, 0, 0, 0);
    this.loop.resetAccumulator();
    ctx.state.set(options.state ?? 'ActionMode');
    ctx.events.emit('runStarted', { floorId, day: ctx.run.day, newGame });
  }

  resetCareer(): void {
    const ctx = this.ctx;
    ctx.save.reset('profile');
    ctx.upgrades.resetAll();
    ctx.player.inventory.clear();
    this.applyProfile();
  }

  returnToMenu(): void {
    const ctx = this.ctx;
    this.persistProfile();
    ctx.state.set('MainMenu');
    this.showMenuBackdrop();
  }

  simulate(seconds: number): number {
    const ctx = this.ctx;
    if (!ctx.state.isSimulating || !(seconds > 0)) return 0;
    const steps = this.loop.stepSeconds(seconds);
    // Bring the visuals in line so a render or screenshot right after shows the new state.
    this.time.alpha = 1;
    this.visualUpdate(steps * FIXED_DT, 1);
    return steps;
  }

  renderNow(): void {
    const ctx = this.ctx;
    if (!ctx.render) return;
    ctx.ui?.update(0);
    ctx.render.render(ctx.scene, ctx.camera.camera, 0);
  }

  /** Copies the hero's progress into the save and writes it. */
  persistProfile(): void {
    const ctx = this.ctx;
    const profile = ctx.save.data.profile;
    profile.level = ctx.player.stats.level;
    profile.totalXp = ctx.player.stats.totalXp;
    profile.inventory = ctx.player.inventory.toJSON();
    profile.karmaMultiplier = ctx.run.karmaMultiplier;
    profile.day = ctx.run.day;
    profile.totalScore = Math.max(0, Math.floor(ctx.run.score));
    profile.hasVisor = ctx.player.visor.hasVisor;
    profile.bestCombo = Math.max(profile.bestCombo, ctx.services.score.floorStats.maxCombo);
    ctx.save.commit();
  }

  adoptSave(text: string, options: { force?: boolean } = {}): SaveAdoptResult {
    const ctx = this.ctx;
    if (this.booted && ctx.state.current !== 'MainMenu') return 'busy';
    const before = ctx.settings.all() as unknown as Record<string, unknown>;
    const result = ctx.save.adopt(text, options);
    if (result !== 'adopted') return result;
    ctx.settings.useDescriptors(ctx.registries.settings);
    const after = ctx.settings.all() as unknown as Record<string, unknown>;
    for (const key of Object.keys(after)) {
      if (after[key] === before[key]) continue;
      ctx.events.emit('settingsChanged', { key: key as keyof SettingsData, value: after[key] as SettingsData[keyof SettingsData] });
    }
    // Before boot the profile is applied by boot itself (the systems are not started yet).
    if (this.booted) this.applyProfile();
    ctx.events.emit('saveAdopted', { revision: ctx.save.data.revision });
    return result;
  }

  get appActive(): boolean {
    return !this.docHidden && !this.hostInactive;
  }

  setAppActive(active: boolean): void {
    this.hostInactive = !active;
    this.refreshAppActive();
  }

  back(): void {
    // What the Esc key is bound to (see KeyboardMouseSource): pause in play, cancel in screens.
    this.scripted.press('pause');
    this.scripted.press('cancel');
  }

  /** Applies the saved profile to the hero (boot, after loading or resetting a save). */
  applyProfile(): void {
    const ctx = this.ctx;
    const profile = ctx.save.data.profile;
    ctx.player.stats.setTotalXp(profile.totalXp);
    ctx.player.inventory.restore(profile.inventory);
    ctx.run.day = profile.day;
    ctx.run.karmaMultiplier = profile.karmaMultiplier;
    ctx.upgrades.applyAll();
    ctx.player.stats.refill();
    ctx.player.stats.flush();
  }

  /**
   * Whom the camera keeps in view: the hero's current target, else the nearest fighting enemy
   * within the camera's combat radius; null when nobody is near (or outside ActionMode).
   */
  private combatFocus(): { x: number; z: number } | null {
    const ctx = this.ctx;
    if (ctx.state.current !== 'ActionMode' || !ctx.player.alive) return null;
    const radius = ctx.camera.config.combatRadius;
    const hero = ctx.player.position;
    const target = ctx.player.combat.target;
    if (target && target.alive && Math.hypot(target.position.x - hero.x, target.position.z - hero.z) <= radius) return target.position;
    const near = this.focusScratch;
    near.length = 0;
    ctx.services.enemies.queryRadius(hero, radius, near);
    const first = near[0];
    near.length = 0;
    return first ? first.position : null;
  }

  // ---- loop --------------------------------------------------------------------------------------

  /** One rendered frame. `dt` is real seconds. Public so tests can drive frames by hand. */
  frame(dt: number): void {
    if (this.fatal) return;
    const ctx = this.ctx;
    const time = this.time;
    time.frameDt = dt;
    time.realTime += dt;
    time.frame++;
    ctx.state.tick(dt);

    if (ctx.state.isSimulating) {
      if (!this._realtimePaused) this.loop.advance(dt);
    } else {
      // Menus and pause: the input clock follows real time so presses still expire.
      ctx.input.update(dt);
      // Esc / Start resumes - unless a screen was opened over the pause screen (settings): then the
      // same key belongs to that screen (its onCancel closes it).
      if (ctx.state.isPaused && !ctx.ui?.hasManualScreen() && ctx.input.consumePress('pause', 0)) ctx.state.resume();
    }
    time.alpha = ctx.state.isSimulating && !this._realtimePaused ? Math.min(1, this.loop.alpha) : 1;
    const frozen = ctx.state.isPaused || (this._realtimePaused && ctx.state.isSimulating);
    this.visualUpdate(frozen ? 0 : dt, time.alpha);
    ctx.ui?.update(dt);
    if (ctx.render && this.renderEnabled) {
      ctx.render.render(ctx.scene, ctx.camera.camera, dt);
      if (this.autoQuality && ctx.state.isSimulating && !this._realtimePaused && this.governor.sample(dt)) {
        const cheaper = cheaperPreset(ctx.render.quality.preset);
        if (cheaper) {
          console.info(`[Render] frame rate under 25 fps: quality ${ctx.render.quality.preset} -> ${cheaper}`);
          ctx.render.setQuality(cheaper);
        }
      }
    }
  }

  /** One fixed simulation step. */
  private tick(dt: number): void {
    const ctx = this.ctx;
    this.time.tick = this.loop.tick;
    this.time.simTime = this.loop.simTime;
    this.levelPristine = false;
    ctx.input.update(dt);
    if (ctx.input.consumePress('pause')) {
      ctx.state.pause();
      this.loop.halt();
      return;
    }
    ctx.run.floorTime += dt;
    ctx.systems.fixedUpdate(dt);
    // A system left the simulated states (game over, summary): stop this batch of steps here.
    if (!ctx.state.isSimulating) this.loop.halt();
  }

  private visualUpdate(visualDt: number, alpha: number): void {
    const ctx = this.ctx;
    ctx.systems.frameUpdate(visualDt, alpha);
    ctx.tweens.update(visualDt);
    const services = ctx.services;
    services.vfx.update(visualDt);
    services.visorFx.update(visualDt);
    services.arMarkers.update(visualDt, ctx.camera.camera);
    const cam = ctx.camera.camera.position;
    this.listener.x = cam.x;
    this.listener.y = cam.y;
    this.listener.z = cam.z;
    services.audio.setListener(this.listener, ctx.camera.yaw);
    services.audio.update(this.time.frameDt);
  }
  private readonly listener = { x: 0, y: 0, z: 0 };

  // ---- internals ---------------------------------------------------------------------------------

  private addBuiltInSystems(): void {
    const ctx = this.ctx;
    const systems = ctx.systems;
    systems.add({
      id: 'player',
      order: SystemOrder.Player,
      fixedUpdate: (dt) => ctx.player.fixedUpdate(dt),
      frameUpdate: (visualDt, alpha) => ctx.player.frameUpdate(visualDt, alpha),
      snapshot: () => ({ action: ctx.player.currentAction, defeated: ctx.player.isDefeated }),
    });
    systems.add(ctx.gadgets);
    systems.add(ctx.interaction);
    systems.add({
      id: 'level',
      order: SystemOrder.Level,
      fixedUpdate: (dt) => {
        ctx.level?.fixedUpdate(dt);
        ctx.player.syncFromBody();
      },
      frameUpdate: (visualDt) => ctx.level?.frameUpdate(visualDt),
    });
    systems.add({
      id: 'camera',
      order: SystemOrder.Camera,
      fixedUpdate: (dt) => {
        const look = ctx.input.look;
        const s = this.lookScale;
        ctx.camera.setCombatFocus(this.combatFocus());
        ctx.camera.fixedUpdate(dt, look.x * s, look.y * s * (this.invertY ? -1 : 1), ctx.input.zoom);
      },
      frameUpdate: (visualDt, alpha) => {
        ctx.camera.frameUpdate(visualDt, alpha);
        // Pressed against a wall the camera ends up a step behind the hero: he turns see-through.
        const opacity = Math.round(ctx.camera.subjectOpacity * 50) / 50;
        if (opacity !== this.heroOpacity) {
          this.heroOpacity = opacity;
          ctx.player.rig.setOpacity(opacity);
        }
      },
    });
  }
  private heroOpacity = 1;
  private lookScale = 1;
  private invertY = false;

  /** The first floor with a slow fly-around and the hero standing idle at his spawn. */
  private showMenuBackdrop(): void {
    const ctx = this.ctx;
    const first = ctx.registries.floors.all()[0];
    if (!first) return;
    try {
      if (!ctx.level || ctx.level.id !== first.id || !this.levelPristine) this.loadFloor(first.id);
      ctx.player.revive();
      ctx.player.teleport(first.playerSpawn.x, first.playerSpawn.z, first.playerSpawn.facing);
      const orbit = first.camera?.menuOrbit;
      const b = first.bounds;
      if (orbit) ctx.camera.orbit(orbit.center, orbit.radius, orbit.height, orbit.speed, 0.6);
      else ctx.camera.orbit({ x: (b.minX + b.maxX) / 2, y: 1.6, z: (b.minZ + b.maxZ) / 2 }, Math.min(b.maxX - b.minX, b.maxZ - b.minZ) * 0.35, 4.2, 0.045, 0.6);
    } catch (error) {
      console.error('[Game] could not build the menu backdrop', error);
    }
  }

  private applySetting(key: string): void {
    const ctx = this.ctx;
    const s = ctx.settings;
    switch (key) {
      case 'lang':
        ctx.loc.setLang(s.get('lang'));
        if (ctx.render) ctx.render.canvas.ownerDocument.documentElement.lang = ctx.loc.lang;
        break;
      case 'quality': {
        const q = s.get('quality');
        this.autoQuality = q === 'auto';
        this.governor.reset();
        ctx.render?.setQuality(q === 'auto' ? RenderSystem.detectPreset() : q);
        break;
      }
      case 'reduceFlashing':
        ctx.camera.shakeScale = s.get('reduceFlashing') ? 0.25 : 1;
        ctx.services.visorFx.setReduceFlashing(s.get('reduceFlashing'));
        break;
      case 'masterVolume':
        ctx.services.audio.setVolume('master', s.get('masterVolume'));
        break;
      case 'musicVolume':
        ctx.services.audio.setVolume('music', s.get('musicVolume'));
        break;
      case 'sfxVolume':
        ctx.services.audio.setVolume('sfx', s.get('sfxVolume'));
        break;
      case 'lookSensitivity':
      case 'invertY':
        this.lookScale = s.get('lookSensitivity');
        this.invertY = s.get('invertY');
        break;
      case 'haptics':
        ctx.services.platform.setHapticsEnabled(s.get('haptics'));
        break;
      default:
        break;
    }
  }

  /** Pauses and mutes when the tab is hidden or the host deactivated the app; unmutes when it is back. */
  private refreshAppActive(): void {
    const ctx = this.ctx;
    const active = this.appActive;
    if (active === this.lastAppActive) return;
    this.lastAppActive = active;
    if (!active && ctx.state.started && ctx.state.isSimulating) ctx.state.pause();
    ctx.services.audio.setPaused(!active || ctx.state.isPaused);
    ctx.events.emit('appActiveChanged', { active });
  }
  private lastAppActive = true;

  /** Vibration feedback for the moments that matter; the platform decides whether anything is felt. */
  private wireHaptics(): void {
    const ctx = this.ctx;
    const pulse = (kind: HapticKind): void => {
      try {
        ctx.services.platform.haptic(kind);
      } catch {
        /* feedback must never break the game */
      }
    };
    this.disposers.push(
      ctx.events.on('attackHit', ({ attack, result }) => {
        if (result.applied > 0) pulse(attack === 'heavy' || result.info.isCrit ? 'medium' : 'light');
      }),
      ctx.events.on('playerDamaged', ({ applied }) => {
        if (applied > 0) pulse('heavy');
      }),
      ctx.events.on('playerDefeated', () => pulse('error')),
      ctx.events.on('floorCleared', () => pulse('success')),
      ctx.events.on('playerLevelUp', () => pulse('success')),
      ctx.events.on('gadgetFailed', () => pulse('warning')),
    );
  }

  private applyQuality(quality: QualitySettings): void {
    const ctx = this.ctx;
    ctx.lights.setQuality(quality);
    ctx.level?.setQuality(quality);
    if (ctx.render) ctx.render.renderer.shadowMap.needsUpdate = true;
  }

  /**
   * Debug: the loaded floor no longer matches what would be built now (`ctx.debug.bareFloors` or a
   * registry changed). Behind the main menu the backdrop is rebuilt at once; during a run the floor
   * stays as it is and the next run start or floor load builds it anew.
   */
  invalidateFloor(): void {
    const ctx = this.ctx;
    if (!ctx.level) return;
    this.levelPristine = false;
    if (ctx.state.started && ctx.state.current === 'MainMenu') this.showMenuBackdrop();
  }

  /** Switches the game state from outside the normal flow (debug API). */
  forceState(state: GameState): void {
    const ctx = this.ctx;
    if (state === 'Paused') ctx.state.pause();
    else if (ctx.state.isPaused && (state === 'ActionMode' || state === 'BankRoutine') && ctx.state.pausedFrom === state) ctx.state.resume();
    else if ((state === 'ActionMode' || state === 'BankRoutine') && !ctx.state.isSimulating && !ctx.state.isPaused) this.startRun({ state, floorId: ctx.run.floorId ?? undefined });
    else if (state === 'MainMenu') this.returnToMenu();
    else ctx.state.set(state);
  }

  dispose(): void {
    this.stop();
    this.fatal = true;
    const ctx = this.ctx;
    this.unloadFloor();
    for (const d of this.disposers) d();
    this.disposers.length = 0;
    ctx.systems.dispose();
    ctx.ui?.dispose();
    ctx.input.detach();
    ctx.player.dispose();
    ctx.lights.dispose();
    ctx.characters.dispose();
    ctx.materials.dispose();
    ctx.render?.dispose();
    ctx.events.clear();
  }
}
