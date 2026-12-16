import type * as THREE from 'three';
import type { Vec3 } from './types';

/**
 * Service interfaces with harmless default implementations. The real ones (audio synth, particle
 * VFX, visor post-processing, AR marker layer) arrive in their own files and are swapped in with
 * `ctx.services.provide('<name>', implementation)` - typically from a `*.plugin.ts` file.
 *
 * Callers must always go through `ctx.services.<name>` at the moment of use and never cache the
 * reference, otherwise they would keep talking to the default after a swap.
 */

// ---- audio -------------------------------------------------------------------------------

/**
 * Sound ids are free-form strings: '<group>.<name>'. Unknown ids must be ignored silently.
 * The agreed vocabulary - every id the foundation plays and the ids reserved for content - is
 * SOUND_IDS in src/core/ids.ts; music track ids are MUSIC_TRACKS there.
 * Music is not started by the foundation: the audio module follows `gameStateChanged`,
 * `floorLoaded` (FloorDefinition.music names the track), `robberyStarted` and `waveStarted`.
 */
export type SoundId = string;
export type AudioBus = 'master' | 'music' | 'sfx';

export interface AudioPlayOptions {
  /** 0..1, multiplied with the bus volume. Default 1. */
  volume?: number;
  /** Playback rate / pitch multiplier. Default 1. */
  pitch?: number;
  /** Random pitch spread, e.g. 0.1 = +-10 %. */
  pitchJitter?: number;
  /** World position for distance attenuation and stereo panning. */
  position?: Vec3;
  /** Seconds to wait before the sound starts. */
  delay?: number;
}

export interface IAudio {
  /**
   * Creates/resumes the audio context. Must be called from inside a user gesture handler;
   * safe to call repeatedly; must never throw (a refusal is swallowed).
   */
  unlock(): void;
  /** Plays a one-shot. Never throws, silently ignores unknown ids and a locked context. */
  play(id: SoundId, opts?: AudioPlayOptions): void;
  /** Applies/removes the "electronic" filter on the mix while the visor is on. */
  setVisorFilter(active: boolean, transitionSec?: number): void;
  /** Starts (or cross-fades to) a generative music track, e.g. 'menu', 'routine', 'action', 'boss'. */
  playMusic(trackId: string, fadeSec?: number): void;
  stopMusic(fadeSec?: number): void;
  /** 0..1 combat intensity for layered music. */
  setMusicIntensity(intensity: number): void;
  setVolume(bus: AudioBus, volume: number): void;
  /** Mutes/suspends while the game is paused or the tab is hidden. */
  setPaused(paused: boolean): void;
  /** Listener position/orientation for positional sounds; called once per frame. */
  setListener(position: Vec3, yaw: number): void;
  update(frameDt: number): void;
  dispose(): void;
}

export class NullAudio implements IAudio {
  unlock(): void {}
  play(_id: SoundId, _opts?: AudioPlayOptions): void {}
  setVisorFilter(_active: boolean, _transitionSec?: number): void {}
  playMusic(_trackId: string, _fadeSec?: number): void {}
  stopMusic(_fadeSec?: number): void {}
  setMusicIntensity(_intensity: number): void {}
  setVolume(_bus: AudioBus, _volume: number): void {}
  setPaused(_paused: boolean): void {}
  setListener(_position: Vec3, _yaw: number): void {}
  update(_frameDt: number): void {}
  dispose(): void {}
}

// ---- VFX ---------------------------------------------------------------------------------

/**
 * Known effect kinds. Add your own by declaration merging:
 *   declare module '../core/services' { interface VfxKinds { confetti: true } }
 */
export interface VfxKinds {
  /** Short burst of sparks at a hit point. */
  hitSpark: true;
  /** Bigger burst for heavy / critical hits. */
  hitHeavy: true;
  /** Floating number or short text rising from a point (opts.text or opts.value). */
  floatingNumber: true;
  /** Puff of dust on the floor (dash start, landing, knock-down). */
  dust: true;
  /** Streak left behind a dash. */
  dashTrail: true;
  /** Dizzy stars circling over a knocked-out character (attach with opts.attachTo). */
  stunStars: true;
  /** Expanding ring on the floor (energy pulse, heavy slam). */
  shockwave: true;
  /** Shield bubble flash when damage is absorbed. */
  shieldHit: true;
  /** Small sparkle for pickups and good deeds. */
  sparkle: true;
  /**
   * Floor marking of an incoming enemy attack. opts: attachTo (the enemy's root, forward = +Z),
   * shape ('sector' | 'disc' | 'lane'), radius (reach in metres), arc (degrees), duration (the
   * wind-up). Stop it through the returned handle.
   */
  telegraph: true;
  /** "!" over a character that has just noticed the hero (opts.attachTo, opts.height). */
  alertMark: true;
  /** Swing trail of a melee attack (opts.attachTo, opts.direction, opts.radius, opts.arc). */
  swingArc: true;
  /** Holo-shield bubble around a character (opts.attachTo, opts.radius); stop it through the handle. */
  shieldBubble: true;
  /** Electric arc between `position` and opts.target (taser, drone zap). */
  taserArc: true;
  /** Glass shattering at a point (opts.direction). */
  glassBreak: true;
  /** A pickup being collected (opts.color, opts.text). */
  pickup: true;
  /** Static crackle around a jammer (opts.attachTo, opts.radius); stop it through the handle. */
  jamStatic: true;
  /** Zip-tie flash on a knocked-out enemy (opts.attachTo). */
  zipTie: true;
}
export type VfxKind = keyof VfxKinds;

export interface VfxOptions {
  /** Text for floatingNumber (already localised). */
  text?: string;
  /** Number for floatingNumber when no text is given. */
  value?: number;
  /** Hex colour, e.g. 0x39e6ff. */
  color?: number;
  /** Uniform size multiplier. Default 1. */
  scale?: number;
  /** Radius in metres for area effects. */
  radius?: number;
  /** Main direction of the effect (need not be normalised). */
  direction?: Vec3;
  /** Lifetime override in seconds. */
  duration?: number;
  /** Particle count multiplier. */
  intensity?: number;
  /** Marks a critical hit (bigger, different colour and shape - never colour alone). */
  crit?: boolean;
  /** Follow this object for the lifetime of the effect. */
  attachTo?: THREE.Object3D;
  /** Second point for effects that span two (taserArc). */
  target?: Vec3;
  /** Height above `position` / the attached object, metres. */
  height?: number;
  /** Opening angle in degrees for sector-shaped effects (telegraph, swingArc). */
  arc?: number;
  /** Shape of a telegraph. */
  shape?: 'sector' | 'disc' | 'lane';
  /** 0..1 progress for effects driven from outside (the telegraph's fill). */
  progress?: number;
}

/** A live effect that its owner may end early (attached and looping effects). */
export interface VfxHandle {
  /** False once the effect has ended or was stopped. */
  readonly alive: boolean;
  /** Ends the effect, fading over `fadeSec` seconds (default: the effect's own fade-out). */
  stop(fadeSec?: number): void;
  /** Changes options of a running effect (e.g. `{ progress: 0.6 }` on a telegraph). Optional. */
  update?(patch: Partial<VfxOptions>): void;
}

export interface IVfx {
  /**
   * Spawns a pooled effect. Never throws; unknown kinds are ignored (null). Returns a handle for
   * effects that last (attached, looping, long); one-shots may return null.
   */
  spawn(kind: VfxKind, position: Vec3, opts?: VfxOptions): VfxHandle | null;
  /**
   * True when this implementation draws `kind`. The foundation draws its own plain version of
   * 'stunStars', 'telegraph', 'alertMark' and 'zipTie' on enemies and hands each of them over to
   * the VFX service as soon as handles(kind) is true - so a real VFX module replaces them just by
   * being provided.
   */
  handles(kind: VfxKind): boolean;
  /** Advances effects; called once per rendered frame with the visual dt (0 while paused). */
  update(frameDt: number): void;
  /** Removes all live effects (floor unload). */
  clear(): void;
  dispose(): void;
}

export class NullVfx implements IVfx {
  spawn(_kind: VfxKind, _position: Vec3, _opts?: VfxOptions): VfxHandle | null {
    return null;
  }
  handles(_kind: VfxKind): boolean {
    return false;
  }
  update(_frameDt: number): void {}
  clear(): void {}
  dispose(): void {}
}

// ---- visor post-processing ------------------------------------------------------------------

export interface VisorFxTransition {
  /** Seconds for the glitch/vignette transition. Default chosen by the implementation. */
  transitionSec?: number;
  /** Skip the transition (state restore, tests). */
  instant?: boolean;
}

/** Screen-space look of the AR mode: vignette, glitch transition, neon grid, colour grade. */
export interface IVisorFX {
  readonly active: boolean;
  /** 0..1 overall strength of the effect while active. */
  readonly intensity: number;
  /** Turns the AR look on/off with a transition. */
  setActive(active: boolean, transition?: VisorFxTransition): void;
  setIntensity(intensity: number): void;
  /** 0..1 interference when a `tech` enemy jams the visor. */
  setJam(amount: number): void;
  /** Tones down glitch and flashes (accessibility setting). */
  setReduceFlashing(reduce: boolean): void;
  /** Called once per rendered frame. */
  update(frameDt: number): void;
  dispose(): void;
}

export class NullVisorFX implements IVisorFX {
  private _active = false;
  private _intensity = 1;
  get active(): boolean {
    return this._active;
  }
  get intensity(): number {
    return this._intensity;
  }
  setActive(active: boolean, _transition?: VisorFxTransition): void {
    this._active = active;
  }
  setIntensity(intensity: number): void {
    this._intensity = Math.min(1, Math.max(0, intensity));
  }
  setJam(_amount: number): void {}
  setReduceFlashing(_reduce: boolean): void {}
  update(_frameDt: number): void {}
  dispose(): void {}
}

// ---- AR markers ----------------------------------------------------------------------------

/**
 * Known marker kinds. Extend by declaration merging:
 *   declare module '../core/services' { interface ARMarkerKinds { drone: true } }
 */
export interface ARMarkerKinds {
  enemy: true;
  hostage: true;
  loot: true;
  interactable: true;
  objective: true;
  exit: true;
  vent: true;
  weakPoint: true;
  navArrow: true;
}
export type ARMarkerKind = keyof ARMarkerKinds;

/** What a marker is attached to: a scene object (followed every frame) or a fixed world position. */
export type ARMarkerAnchor = THREE.Object3D | Vec3;

export interface ARMarkerSpec {
  kind: ARMarkerKind;
  anchor: ARMarkerAnchor;
  /** Height above the anchor in metres. Default 0. */
  offsetY?: number;
  /** True (default): visible only while the visor is on. False: always visible (soft routine prompts). */
  arOnly?: boolean;
  /** Short text next to the icon, already localised. */
  label?: string;
  /** Icon id understood by the marker layer (free-form; falls back to the kind's default icon). */
  icon?: string;
  /** Hex colour override. Shape/icon must still distinguish kinds - never colour alone. */
  color?: number;
  /** Level badge (enemies). */
  level?: number;
  /** 0..1 health/progress bar; omit for no bar. */
  bar?: number;
  /** Show on the minimap too. Default true. */
  minimap?: boolean;
  /** Hide beyond this distance from the camera (metres). */
  maxDistance?: number;
  /** Id of the combatant the marker belongs to (enemies, colleagues): maps a marker back to its entity. */
  entityId?: number;
  /**
   * What the marker says about its subject right now. 'idle' (default); 'open': act now (a weak
   * point that can be hit, an unlocked exit); 'warn': danger (an enemy winding up, a jammer);
   * 'done': finished (a freed colleague, a disarmed trap). Layers show it with shape, not colour alone.
   */
  state?: ARMarkerStateId;
}

export type ARMarkerStateId = 'idle' | 'open' | 'warn' | 'done';

export interface ARMarkerHandle {
  readonly id: number;
  /** Changes some fields of the marker (e.g. `{ bar: 0.4 }`). */
  update(patch: Partial<ARMarkerSpec>): void;
  setVisible(visible: boolean): void;
  remove(): void;
}

/** Read-only view used by the minimap and tests. */
export interface ARMarkerState {
  readonly id: number;
  readonly spec: Readonly<ARMarkerSpec>;
  readonly visible: boolean;
  /** Current world position of the anchor (+ offset). */
  readonly position: Readonly<Vec3>;
}

export interface IARMarkers {
  add(spec: ARMarkerSpec): ARMarkerHandle;
  remove(id: number): void;
  clear(): void;
  /** Shows/hides the arOnly markers. Driven by the visor system. */
  setVisorActive(active: boolean): void;
  /** All markers, for the minimap. */
  list(): readonly ARMarkerState[];
  /** Projects markers to the screen; called once per rendered frame. */
  update(frameDt: number, camera: THREE.Camera): void;
  dispose(): void;
}

/** Keeps the bookkeeping (so the minimap and tests work) but draws nothing. */
export class NullARMarkers implements IARMarkers {
  private nextId = 1;
  private readonly markers = new Map<number, { id: number; spec: ARMarkerSpec; visible: boolean; position: Vec3 }>();
  private cache: ARMarkerState[] | null = null;

  add(spec: ARMarkerSpec): ARMarkerHandle {
    const id = this.nextId++;
    const state = { id, spec: { ...spec }, visible: true, position: { x: 0, y: 0, z: 0 } };
    this.markers.set(id, state);
    this.cache = null;
    NullARMarkers.resolve(state);
    return {
      id,
      update: (patch) => {
        Object.assign(state.spec, patch);
        NullARMarkers.resolve(state);
      },
      setVisible: (visible) => {
        state.visible = visible;
      },
      remove: () => this.remove(id),
    };
  }

  remove(id: number): void {
    if (this.markers.delete(id)) this.cache = null;
  }

  clear(): void {
    this.markers.clear();
    this.cache = null;
  }

  setVisorActive(_active: boolean): void {}

  list(): readonly ARMarkerState[] {
    if (!this.cache) this.cache = [...this.markers.values()];
    return this.cache;
  }

  update(_frameDt: number, _camera: THREE.Camera): void {
    for (const m of this.markers.values()) NullARMarkers.resolve(m);
  }

  dispose(): void {
    this.clear();
  }

  private static resolve(state: { spec: ARMarkerSpec; position: Vec3 }): void {
    const anchor = state.spec.anchor as THREE.Object3D & Vec3;
    const off = state.spec.offsetY ?? 0;
    if ((anchor as THREE.Object3D).isObject3D) {
      const e = (anchor as THREE.Object3D).matrixWorld.elements;
      state.position.x = e[12] as number;
      state.position.y = (e[13] as number) + off;
      state.position.z = e[14] as number;
    } else {
      state.position.x = anchor.x;
      state.position.y = anchor.y + off;
      state.position.z = anchor.z;
    }
  }
}
