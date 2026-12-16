import type * as THREE from 'three';
import type { GameBalanceConfig } from '../configs/GameBalanceConfig';
import type { PlayerConfig } from '../configs/PlayerConfig';
import type { EnemyTypeDefinition } from '../configs/EnemyDefinition';
import type { FloorDefinition } from '../configs/FloorDefinition';
import type { GadgetDefinition } from '../configs/GadgetDefinition';
import type { UpgradeDefinition } from '../configs/UpgradeDefinition';
import type { InteractableKindDefinition } from '../level/Interactable';
import type { InteractionSystem } from '../level/InteractionSystem';
import type { Level } from '../level/Level';
import type { PropDefinition } from '../level/LevelBuilder';
import type { GadgetSystem } from '../player/GadgetSystem';
import type { Player } from '../player/Player';
import type { UpgradeManager } from '../player/UpgradeManager';
import type { CameraRig } from '../render/CameraRig';
import type { CharacterFactory } from '../render/CharacterRig';
import type { LightRig } from '../render/Lighting';
import type { MaterialLibrary } from '../render/materials';
import type { RenderSystem } from '../render/Renderer';
import type { TweenRunner } from '../render/Tween';
import type { HudWidgetDefinition, UIRoot, UIScreenDefinition } from '../ui/UIRoot';
import type { IEnemyManager, IFlowDirector, IProjectileSystem, IScoreManager, IWaveManager } from './contracts';
import { NullEnemyManager, NullFlowDirector, NullProjectileSystem, NullScoreManager, NullWaveManager } from './contracts';
import type { DamageSystem } from './Damage';
import type { EventBus } from './EventBus';
import type { GameStateManager } from './GameStateManager';
import type { InputManager } from './Input';
import type { ILeaderboard } from './Leaderboard';
import type { Loc } from './Loc';
import type { Registry } from './Registry';
import type { Rng } from './Rng';
import { WebPlatform, type IPlatform } from './platform';
import type { ISaveSystem, SaveAdoptResult } from './SaveSystem';
import type { Settings } from './Settings';
import type { SettingDescriptor } from './SettingsSchema';
import type { SystemManager } from './Systems';
import { NullARMarkers, NullAudio, NullVfx, NullVisorFX, type IARMarkers, type IAudio, type IVfx, type IVisorFX } from './services';
import type { Vec3 } from './types';

/**
 * Swappable services. Add your own service type by declaration merging:
 *
 *   declare module '../core/GameContext' { interface ServiceMap { score: IScoreManager } }
 *   ctx.services.provide('score', new ScoreManager(ctx));
 *   ctx.services.get('score').add(...);
 */
export interface ServiceMap {
  audio: IAudio;
  vfx: IVfx;
  visorFx: IVisorFX;
  arMarkers: IARMarkers;
  enemies: IEnemyManager;
  projectiles: IProjectileSystem;
  waves: IWaveManager;
  score: IScoreManager;
  flow: IFlowDirector;
  leaderboard: ILeaderboard;
  platform: IPlatform;
}

/**
 * Service container. Always read a service at the moment of use (`ctx.services.audio.play(...)`);
 * never keep the reference, because implementations are swapped in after boot.
 */
export class Services {
  private readonly impl: Partial<ServiceMap> = {
    audio: new NullAudio(),
    vfx: new NullVfx(),
    visorFx: new NullVisorFX(),
    arMarkers: new NullARMarkers(),
    enemies: new NullEnemyManager(),
    projectiles: new NullProjectileSystem(),
    waves: new NullWaveManager(),
    score: new NullScoreManager(),
    flow: new NullFlowDirector(),
    platform: new WebPlatform(null),
  };

  get audio(): IAudio {
    return this.impl.audio as IAudio;
  }
  get vfx(): IVfx {
    return this.impl.vfx as IVfx;
  }
  get visorFx(): IVisorFX {
    return this.impl.visorFx as IVisorFX;
  }
  get arMarkers(): IARMarkers {
    return this.impl.arMarkers as IARMarkers;
  }
  get enemies(): IEnemyManager {
    return this.impl.enemies as IEnemyManager;
  }
  get projectiles(): IProjectileSystem {
    return this.impl.projectiles as IProjectileSystem;
  }
  get waves(): IWaveManager {
    return this.impl.waves as IWaveManager;
  }
  get score(): IScoreManager {
    return this.impl.score as IScoreManager;
  }
  get flow(): IFlowDirector {
    return this.impl.flow as IFlowDirector;
  }
  get leaderboard(): ILeaderboard {
    return this.impl.leaderboard as ILeaderboard;
  }
  get platform(): IPlatform {
    return this.impl.platform as IPlatform;
  }

  /** Installs (or replaces) an implementation. The previous one is disposed if it has dispose(). */
  provide<K extends keyof ServiceMap>(name: K, implementation: ServiceMap[K]): void {
    const previous = this.impl[name] as { dispose?: () => void } | undefined;
    if (previous === (implementation as unknown)) return;
    this.impl[name] = implementation;
    try {
      previous?.dispose?.();
    } catch (error) {
      console.error(`[Services] disposing the previous "${String(name)}" threw`, error);
    }
  }

  /** Returns a service or throws when nothing was provided under that name. */
  get<K extends keyof ServiceMap>(name: K): ServiceMap[K] {
    const s = this.impl[name];
    if (s === undefined) throw new Error(`[Services] no service "${String(name)}" has been provided`);
    return s as ServiceMap[K];
  }

  has(name: keyof ServiceMap): boolean {
    return this.impl[name] !== undefined;
  }
}

/** Every content registry. All of them are filled automatically at boot (see registries.ts). */
export interface Registries {
  /** src/ai/types/*.ts */
  readonly enemies: Registry<EnemyTypeDefinition>;
  /** src/level/floors/*.ts */
  readonly floors: Registry<FloorDefinition>;
  /** src/level/interactables/*.ts */
  readonly interactables: Registry<InteractableKindDefinition>;
  /** src/level/props/*.ts */
  readonly props: Registry<PropDefinition>;
  /** src/player/gadgets/*.ts */
  readonly gadgets: Registry<GadgetDefinition>;
  /** src/configs/upgrades/*.ts */
  readonly upgrades: Registry<UpgradeDefinition>;
  /** src/ui/screens/*.ts */
  readonly screens: Registry<UIScreenDefinition>;
  /** src/ui/hud/*.ts */
  readonly hudWidgets: Registry<HudWidgetDefinition>;
  /** src/configs/settings/*.ts */
  readonly settings: Registry<SettingDescriptor>;
}

export interface GameConfig {
  readonly player: Readonly<PlayerConfig>;
  readonly balance: Readonly<GameBalanceConfig>;
}

/** Clocks. Updated by Game; read-only for everyone else. */
export interface GameTime {
  /** Fixed simulation steps so far. */
  tick: number;
  /** Simulated seconds (tick / 60). Frozen while paused or in menus. */
  simTime: number;
  /** The fixed step, 1/60. */
  readonly fixedDt: number;
  /** Real seconds of the last rendered frame. */
  frameDt: number;
  /** Real seconds since boot. */
  realTime: number;
  /** Render interpolation factor between the last two simulation steps. */
  alpha: number;
  /** Rendered frames so far. */
  frame: number;
}

/**
 * State of the current run. Flow/score modules add their own fields by declaration merging and
 * give them their first value in their plugin's install():
 *   declare module '../core/GameContext' { interface RunState { rescued: number } }
 *   install(ctx) { ctx.run.rescued = 0; }
 */
export interface RunState {
  /** 1-based day (the four floors repeat every day with stronger waves). */
  day: number;
  /** The loaded floor (behind the main menu: the backdrop floor); null while no floor is loaded. */
  floorId: string | null;
  /** 1.0..3.0, see balance.actionScore. */
  karmaMultiplier: number;
  score: number;
  /** Simulated seconds spent on the current floor. */
  floorTime: number;
  /** Position of the current floor in the play order (registries.floors.all()), 0-based. */
  floorIndex: number;
}

/** Hooks other modules give to the window.__FT__ debug API. */
export interface DebugHooks {
  /** Extra JSON-serialisable sections for __FT__.snapshot(): key -> provider. */
  readonly snapshotProviders: Map<string, () => unknown>;
  /** Named commands callable as __FT__.run(name, ...args). */
  readonly commands: Map<string, (...args: unknown[]) => unknown>;
  /**
   * True while a test asked for floors as their definition describes them and nothing more
   * (`__FT__.useArcadeFlow()` sets it). A module that puts things on a floor at run time - colleagues
   * from `level.hostages`, loot on the 'loot' spawn points, props of the routine - checks this flag
   * in its `onFloorLoaded` and adds nothing while it is set, so the shared combat tests see the same
   * hall whatever modules are in the build. Interactables placed in a floor's own data are not affected.
   */
  bareFloors: boolean;
}

export interface StartRunOptions {
  floorId?: string;
  state?: 'ActionMode' | 'BankRoutine';
  /**
   * True: a new run. Score 0, karma back to 1, day 1 (or `day`). False (default): the run goes on -
   * score, karma and day stay as they are (next floor, restart).
   */
  newGame?: boolean;
  /** Sets ctx.run.day (a continued save, the next day). */
  day?: number;
  /** True: the hero keeps his health, stamina and visor charge instead of being refilled (floor to floor). */
  keepVitals?: boolean;
  /** True: gadget charges, cooldowns and meters are kept instead of being reset (floor to floor). */
  keepGadgets?: boolean;
}

/** What Game exposes to the rest of the code (flow control). */
export interface IGame {
  /** Loads a floor (unloading the current one), places the hero at its spawn. */
  loadFloor(floorId: string): Level;
  unloadFloor(): void;
  /**
   * Starts a run on a floor (default: the first in play order) and enters `state` (default
   * ActionMode). The floor is rebuilt unless it is already loaded and untouched.
   */
  startRun(options?: StartRunOptions): void;
  /** Wipes the saved career (level, XP, upgrades, currency, items, day) and applies the fresh profile. */
  resetCareer(): void;
  /** Back to the main menu (keeps the floor as a backdrop). */
  returnToMenu(): void;
  /** Runs the simulation synchronously for `seconds` (no rendering). Returns the steps run. */
  simulate(seconds: number): number;
  /** Renders one frame immediately (no-op without a renderer). */
  renderNow(): void;
  /** Stops/starts feeding real time into the simulation (debug). */
  setRealtimePaused(paused: boolean): void;
  readonly realtimePaused: boolean;
  /** Copies the hero's progress (level, XP, upgrades, items, gadgets) into the save and writes it. */
  persistProfile(): void;
  /** Applies the saved profile to the hero (after loading or resetting a save). */
  applyProfile(): void;
  /**
   * Takes a save from elsewhere (a platform's cloud copy; the text ISaveSystem.serialize() and
   * SaveMirror.push() produce) and makes the game follow it: settings are re-applied (with
   * `settingsChanged` for every value that differs), the profile is applied, `saveAdopted` is
   * published. Only a copy newer than the local one is taken unless `force` is set. Allowed
   * before boot and in the main menu; while a run is on it changes nothing and returns 'busy'.
   */
  adoptSave(text: string, options?: { force?: boolean }): SaveAdoptResult;
  /**
   * False while the host has hidden or deactivated the app. The game pauses a running simulation
   * and mutes audio when it becomes inactive; it stays paused when it becomes active again. The
   * browser's own `visibilitychange` is handled by the game; a platform module adds its host's
   * signals with setAppActive(). Publishes `appActiveChanged`.
   */
  readonly appActive: boolean;
  setAppActive(active: boolean): void;
  /**
   * The host's back button (or gesture): the same as the Esc key - pauses a running game, resumes
   * from the pause screen, and in any other screen goes to that screen's onCancel.
   */
  back(): void;
}

/**
 * The service container handed to every module. There are no global singletons: whatever a
 * module needs, it takes from here.
 */
export interface GameContext {
  readonly events: EventBus;
  readonly input: InputManager;
  readonly loc: Loc;
  /** Seeded RNG for gameplay rolls. */
  readonly rng: Rng;
  readonly save: ISaveSystem;
  readonly settings: Settings;
  readonly config: GameConfig;
  readonly registries: Registries;
  readonly state: GameStateManager;
  readonly time: GameTime;
  readonly services: Services;
  readonly systems: SystemManager;
  readonly damage: DamageSystem;
  readonly tweens: TweenRunner;
  readonly scene: THREE.Scene;
  readonly materials: MaterialLibrary;
  readonly characters: CharacterFactory;
  readonly lights: LightRig;
  readonly camera: CameraRig;
  /** Null in headless mode (unit tests). */
  readonly render: RenderSystem | null;
  /** Null in headless mode. */
  readonly ui: UIRoot | null;
  readonly player: Player;
  readonly interaction: InteractionSystem;
  readonly gadgets: GadgetSystem;
  readonly upgrades: UpgradeManager;
  readonly run: RunState;
  readonly debug: DebugHooks;
  readonly game: IGame;
  /** The loaded floor, null before the first load. */
  level: Level | null;
  /** Unique ids for entities (the hero is 1). */
  nextEntityId(): number;
}

export type { Vec3 };
