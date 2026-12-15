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
import { QUALITY_PRESETS, RenderSystem, type QualitySettings } from '../render/Renderer';
import { TweenRunner } from '../render/Tween';
import { UIRoot } from '../ui/UIRoot';
import { DamageSystem } from './Damage';
import { EventBus } from './EventBus';
import './events';
import { Services, type GameContext, type GameTime, type IGame, type RunState } from './GameContext';
import { GameStateManager, type GameState } from './GameStateManager';
import { InputManager } from './Input';
import { GamepadSource } from './input/GamepadSource';
import { KeyboardMouseSource } from './input/KeyboardMouseSource';
import { ScriptedSource } from './input/ScriptedSource';
import { TouchSource } from './input/TouchSource';
import { Loc } from './Loc';
import { FIXED_DT, FixedLoop } from './Loop';
import { createRegistries, discoverPlugins, registerLocales } from './registries';
import { Rng } from './Rng';
import { LocalStorageSaveSystem, safeLocalStorage, type ISaveSystem, type KeyValueStorage, type QualityPreset } from './SaveSystem';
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
  private readonly autoPlugins: boolean;
  private timer: THREE.Timer | null = null;
  private booted = false;
  private running = false;
  private _realtimePaused = false;
  /** False once a simulation step has run on the loaded floor (then a new run rebuilds it). */
  private levelPristine = false;
  private renderEnabled = true;
  private nextId = 2;
  private fatal = false;

  constructor(options: GameOptions = {}) {
    const canvas = options.canvas ?? null;
    const events = new EventBus();
    const save = options.save ?? new LocalStorageSaveSystem(options.storage === undefined ? safeLocalStorage() : options.storage);
    save.load();
    const settings = new Settings(save, events);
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
      render = new RenderSystem({ canvas, events, preset: wanted === 'auto' ? RenderSystem.detectPreset() : wanted });
    }
    const scene = new THREE.Scene();
    const lights = new LightRig(scene, render?.renderer ?? null);
    lights.setQuality(render?.quality ?? QUALITY_PRESETS.medium);
    const camera = new CameraRig(render?.aspect ?? 16 / 9);

    this.time = { tick: 0, simTime: 0, fixedDt: FIXED_DT, frameDt: 0, realTime: 0, alpha: 1, frame: 0 };
    const run: RunState = { day: 1, floorId: null, karmaMultiplier: 1, score: 0, floorTime: 0 };

    const ctx = {
      events,
      input,
      loc,
      rng: new Rng(options.seed ?? 'free-teller'),
      save,
      settings,
      config: { player: PLAYER_CONFIG, balance: GAME_BALANCE },
      registries: createRegistries(),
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
      debug: { snapshotProviders: new Map(), commands: new Map() },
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

    this.loop = new FixedLoop({ step: (dt) => this.tick(dt) });
    this.extraPlugins = options.plugins ?? [];
    this.autoPlugins = !options.noAutoPlugins;
    this.addBuiltInSystems();
  }

  // ---- boot --------------------------------------------------------------------------------------

  /**
   * Installs plugins, starts the systems and the UI, applies the saved profile and enters the
   * main menu with the first floor as a backdrop. Call once.
   */
  boot(): void {
    if (this.booted) return;
    this.booted = true;
    const ctx = this.ctx;

    this.disposers.push(
      ctx.events.on('settingsChanged', ({ key }) => this.applySetting(key)),
      ctx.events.on('qualityChanged', ({ quality }) => this.applyQuality(quality)),
      ctx.events.on('viewportResized', ({ width, height }) => ctx.camera.setAspect(width / Math.max(1, height))),
      ctx.events.on('playerLevelUp', () => this.persistProfile()),
    );
    this.applySetting('reduceFlashing');
    this.applySetting('masterVolume');
    this.applySetting('musicVolume');
    this.applySetting('sfxVolume');
    this.applySetting('lookSensitivity');
    this.applySetting('lang');

    const plugins: GamePlugin[] = [...(this.autoPlugins ? discoverPlugins() : []), ...this.extraPlugins];
    plugins.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    for (const plugin of plugins) {
      try {
        const dispose = plugin.install(ctx);
        if (typeof dispose === 'function') this.disposers.push(dispose);
      } catch (error) {
        console.error(`[Game] plugin "${plugin.id}" failed to install`, error);
      }
    }

    ctx.systems.start(ctx);
    this.applyProfile();
    ctx.ui?.start();

    const doc = ctx.render?.canvas.ownerDocument;
    if (doc) {
      const onVisibility = (): void => {
        if (doc.hidden && ctx.state.isSimulating) ctx.state.pause();
        ctx.services.audio.setPaused(doc.hidden || ctx.state.isPaused);
      };
      doc.addEventListener('visibilitychange', onVisibility);
      this.disposers.push(() => doc.removeEventListener('visibilitychange', onVisibility));
    }
    this.disposers.push(
      ctx.events.on('gameStateChanged', ({ to }) => {
        this.loop.resetAccumulator();
        ctx.services.audio.setPaused(to === 'Paused');
      }),
    );

    ctx.state.start('MainMenu');
    this.showMenuBackdrop();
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
    ctx.camera.setWorld(level.collision, def.surfaces.ceilingHeight);
    ctx.player.spawn(level, def.playerSpawn.x, def.playerSpawn.z, def.playerSpawn.facing);
    ctx.run.floorId = floorId;
    ctx.run.floorTime = 0;
    this.levelPristine = true;
    ctx.systems.floorLoaded(level);
    ctx.events.emit('floorLoaded', { floorId, level, buildMs: level.stats.buildMs });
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

  startRun(options: { floorId?: string; state?: 'ActionMode' | 'BankRoutine'; newGame?: boolean } = {}): void {
    const ctx = this.ctx;
    const floorId = options.floorId ?? ctx.registries.floors.all()[0]?.id;
    if (!floorId) throw new Error('[Game] no floors are registered');
    const def = ctx.registries.floors.require(floorId);
    const newGame = options.newGame ?? false;
    if (!ctx.level || ctx.level.id !== floorId || !this.levelPristine) this.loadFloor(floorId);
    if (newGame) {
      ctx.run.score = 0;
      ctx.run.day = ctx.save.data.profile.day;
      ctx.run.karmaMultiplier = ctx.save.data.profile.karmaMultiplier;
    }
    ctx.run.floorId = floorId;
    ctx.run.floorTime = 0;
    ctx.player.revive();
    ctx.gadgets.resetForRun();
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
    ctx.save.commit();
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
      if (ctx.state.isPaused && ctx.input.consumePress('pause', 0)) ctx.state.resume();
    }
    time.alpha = ctx.state.isSimulating && !this._realtimePaused ? Math.min(1, this.loop.alpha) : 1;
    const frozen = ctx.state.isPaused || (this._realtimePaused && ctx.state.isSimulating);
    this.visualUpdate(frozen ? 0 : dt, time.alpha);
    ctx.ui?.update(dt);
    if (ctx.render && this.renderEnabled) ctx.render.render(ctx.scene, ctx.camera.camera, dt);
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
        ctx.camera.fixedUpdate(dt, look.x * s, look.y * s * (this.invertY ? -1 : 1), ctx.input.zoom);
      },
      frameUpdate: (visualDt, alpha) => ctx.camera.frameUpdate(visualDt, alpha),
    });
  }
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
      default:
        break;
    }
  }

  private applyQuality(quality: QualitySettings): void {
    const ctx = this.ctx;
    ctx.lights.setQuality(quality);
    ctx.level?.setQuality(quality);
    if (ctx.render) ctx.render.renderer.shadowMap.needsUpdate = true;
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
