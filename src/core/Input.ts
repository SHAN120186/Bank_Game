import type { EventBus } from './EventBus';
import type { Disposer } from './types';

/**
 * Input ACTION MAP. Gameplay never reads keys or buttons, only actions.
 *
 * Digital actions (buttons): held state, press edges with a short buffer, release edges.
 * Analog actions: `move` (x = right, y = forward, length <= 1, camera-relative) and
 * `look` (x = look right, y = look up, in radians for the current update).
 *
 * Sources (keyboard+mouse, gamepad, touch, scripted) are pluggable and merged every update.
 * `InputManager.update(dt)` is called once per simulation step (and once per frame while the
 * simulation is frozen so menus still get edges); all timing is in update time, so behaviour is
 * identical in real time and when a test steps the simulation synchronously.
 */
export const BUTTON_ACTIONS = [
  'moveForward',
  'moveBack',
  'moveLeft',
  'moveRight',
  'sprint',
  'dash',
  'visor',
  'interact',
  'attackLight',
  'attackHeavy',
  'slot1',
  'slot2',
  'slot3',
  'slot4',
  'pause',
  'confirm',
  'cancel',
] as const;
export type ButtonAction = (typeof BUTTON_ACTIONS)[number];
export type AxisAction = 'move' | 'look';
export type InputDeviceKind = 'keyboard' | 'gamepad' | 'touch' | 'script';

/** Default press buffer in seconds: a press stays "fresh" this long until it is consumed. */
export const INPUT_BUFFER_SEC = 0.12;

const ACTION_COUNT = BUTTON_ACTIONS.length;
const ACTION_INDEX: Record<string, number> = Object.create(null) as Record<string, number>;
BUTTON_ACTIONS.forEach((a, i) => {
  ACTION_INDEX[a] = i;
});

export function isButtonAction(value: unknown): value is ButtonAction {
  return typeof value === 'string' && value in ACTION_INDEX;
}

/** What a source contributes during one update. Sources only ever add to it. */
export class InputSample {
  /** 1 while the action is held by any source. */
  readonly held = new Uint8Array(ACTION_COUNT);
  /** 1 when a press happened since the previous update (even if already released again). */
  readonly tapped = new Uint8Array(ACTION_COUNT);
  /** Analog move, x = right, y = forward. Sources add; the manager clamps the length to 1. */
  moveX = 0;
  moveY = 0;
  /** Look delta in radians for this update: x = look right, y = look up. */
  lookX = 0;
  lookY = 0;
  /** Camera zoom steps for this update (positive = zoom in). */
  zoom = 0;
  /** Set by a source that had any activity, so the manager can track the device in use. */
  activeDevice: InputDeviceKind | null = null;

  hold(action: ButtonAction): void {
    this.held[ACTION_INDEX[action] as number] = 1;
  }

  tap(action: ButtonAction): void {
    this.tapped[ACTION_INDEX[action] as number] = 1;
  }

  reset(): void {
    this.held.fill(0);
    this.tapped.fill(0);
    this.moveX = 0;
    this.moveY = 0;
    this.lookX = 0;
    this.lookY = 0;
    this.zoom = 0;
    this.activeDevice = null;
  }
}

export interface InputSource {
  readonly id: string;
  readonly kind: InputDeviceKind;
  /** Starts listening to DOM events. `target` is the game canvas / root element. */
  attach?(target: HTMLElement): void;
  detach?(): void;
  /** Adds this source's state to the sample. `dt` is the update step in seconds. */
  sample(out: InputSample, dt: number): void;
  /** Releases everything (window blur, state change). */
  reset?(): void;
}

export interface ReadonlyAxis {
  readonly x: number;
  readonly y: number;
}

/**
 * True on a device whose main pointer is a finger (phones, tablets): a coarse primary pointer and
 * a touch screen. A laptop with a touch screen and a mouse stays a keyboard device.
 */
export function detectTouchDevice(win: (Window & typeof globalThis) | null | undefined): boolean {
  if (!win) return false;
  try {
    const nav = win.navigator;
    if (!nav || !(nav.maxTouchPoints > 0)) return false;
    if (typeof win.matchMedia !== 'function') return false;
    return win.matchMedia('(pointer: coarse)').matches && !win.matchMedia('(any-pointer: fine)').matches;
  } catch {
    return false;
  }
}

export class InputManager {
  private readonly sources: InputSource[] = [];
  private readonly sampleBuf = new InputSample();
  private readonly down = new Uint8Array(ACTION_COUNT);
  private readonly pressTime = new Float64Array(ACTION_COUNT).fill(-Infinity);
  private readonly pressFresh = new Uint8Array(ACTION_COUNT);
  private readonly releaseTime = new Float64Array(ACTION_COUNT).fill(-Infinity);
  private readonly downSince = new Float64Array(ACTION_COUNT).fill(-Infinity);
  private readonly _move = { x: 0, y: 0 };
  private readonly _look = { x: 0, y: 0 };
  private _zoom = 0;
  private time = 0;
  private target: HTMLElement | null = null;
  private _lastDevice: InputDeviceKind = 'keyboard';

  constructor(private readonly events?: EventBus) {}

  // ---- sources -------------------------------------------------------------------------

  addSource(source: InputSource): Disposer {
    this.removeSource(source.id);
    this.sources.push(source);
    if (this.target && source.attach) source.attach(this.target);
    return () => this.removeSource(source.id);
  }

  removeSource(id: string): void {
    const i = this.sources.findIndex((s) => s.id === id);
    if (i < 0) return;
    const [s] = this.sources.splice(i, 1);
    s?.detach?.();
  }

  getSource<T extends InputSource = InputSource>(id: string): T | undefined {
    return this.sources.find((s) => s.id === id) as T | undefined;
  }

  /** Attaches every DOM-backed source to the element that receives pointer events. */
  attach(target: HTMLElement): void {
    this.detach();
    this.target = target;
    for (const s of this.sources) s.attach?.(target);
    // A phone or tablet starts as a touch device: its controls must be on screen before any input.
    if (this._lastDevice === 'keyboard' && detectTouchDevice(target.ownerDocument.defaultView)) this.setDevice('touch');
  }

  /** Declares the active input device (normally it follows the last source that reported input). */
  setDevice(device: InputDeviceKind): void {
    if (device === 'script' || device === this._lastDevice) return;
    const previous = this._lastDevice;
    this._lastDevice = device;
    this.events?.emit('inputDeviceChanged', { device, previous });
  }

  detach(): void {
    if (!this.target) return;
    for (const s of this.sources) s.detach?.();
    this.target = null;
  }

  // ---- per-update ----------------------------------------------------------------------

  /** Samples all sources and advances the input clock by dt seconds. */
  update(dt: number): void {
    this.time += dt;
    const sample = this.sampleBuf;
    sample.reset();
    for (let i = 0; i < this.sources.length; i++) (this.sources[i] as InputSource).sample(sample, dt);

    for (let i = 0; i < ACTION_COUNT; i++) {
      const wasDown = this.down[i] === 1;
      const isDown = sample.held[i] === 1 || sample.tapped[i] === 1;
      if (sample.tapped[i] === 1 || (isDown && !wasDown)) {
        this.pressTime[i] = this.time;
        this.pressFresh[i] = 1;
        this.downSince[i] = this.time;
      }
      if (!isDown && wasDown) this.releaseTime[i] = this.time;
      this.down[i] = isDown ? 1 : 0;
    }

    // Digital directions and analog sticks combine; clamp to the unit circle.
    let mx = sample.moveX + (this.down[ACTION_INDEX.moveRight as number] as number) - (this.down[ACTION_INDEX.moveLeft as number] as number);
    let my = sample.moveY + (this.down[ACTION_INDEX.moveForward as number] as number) - (this.down[ACTION_INDEX.moveBack as number] as number);
    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    this._move.x = mx;
    this._move.y = my;
    this._look.x = sample.lookX;
    this._look.y = sample.lookY;
    this._zoom = sample.zoom;

    if (sample.activeDevice) this.setDevice(sample.activeDevice);
  }

  // ---- queries -------------------------------------------------------------------------

  /** True while the action is held. */
  isDown(action: ButtonAction): boolean {
    return this.down[ACTION_INDEX[action] as number] === 1;
  }

  /**
   * True when the action was pressed within the last `buffer` seconds and that press has not
   * been consumed yet. Call consume() once you act on it so one press triggers one action.
   */
  wasPressed(action: ButtonAction, buffer: number = INPUT_BUFFER_SEC): boolean {
    const i = ACTION_INDEX[action] as number;
    return this.pressFresh[i] === 1 && this.time - (this.pressTime[i] as number) <= buffer + 1e-9;
  }

  /** True only during the update in which the press arrived (and it has not been consumed). */
  justPressed(action: ButtonAction): boolean {
    return this.wasPressed(action, 0);
  }

  /** wasPressed() + consume() in one call. */
  consumePress(action: ButtonAction, buffer: number = INPUT_BUFFER_SEC): boolean {
    if (!this.wasPressed(action, buffer)) return false;
    this.consume(action);
    return true;
  }

  /** Marks the latest press of the action as handled. */
  consume(action: ButtonAction): void {
    this.pressFresh[ACTION_INDEX[action] as number] = 0;
  }

  /** True only during the update in which the action was released. */
  wasReleased(action: ButtonAction): boolean {
    return this.releaseTime[ACTION_INDEX[action] as number] === this.time;
  }

  /** Seconds the action has been held, 0 when it is up. */
  heldTime(action: ButtonAction): number {
    const i = ACTION_INDEX[action] as number;
    return this.down[i] === 1 ? this.time - (this.downSince[i] as number) : 0;
  }

  /** Move vector: x = right, y = forward (relative to the camera), length <= 1. */
  get move(): ReadonlyAxis {
    return this._move;
  }

  /** Look delta for this update in radians: x = look right, y = look up. */
  get look(): ReadonlyAxis {
    return this._look;
  }

  /** Zoom steps for this update (positive = closer). */
  get zoom(): number {
    return this._zoom;
  }

  axis(action: AxisAction): ReadonlyAxis {
    return action === 'move' ? this._move : this._look;
  }

  /** The device kind that produced input most recently (never 'script'). */
  get lastDevice(): InputDeviceKind {
    return this._lastDevice;
  }

  /** Input clock in seconds (sum of update dt). */
  get now(): number {
    return this.time;
  }

  /**
   * Forgets every pending press without releasing what is held. Called when the game moves between
   * menus and play, so the press that clicked "Play" or "Resume" (gamepad A is also dash, Esc is
   * also cancel) cannot act a second time on the other side.
   */
  clearPresses(): void {
    this.pressFresh.fill(0);
    this.pressTime.fill(-Infinity);
  }

  /** Releases every action on every source and forgets pending presses. */
  reset(): void {
    for (const s of this.sources) s.reset?.();
    this.down.fill(0);
    this.pressFresh.fill(0);
    this._move.x = this._move.y = 0;
    this._look.x = this._look.y = 0;
    this._zoom = 0;
  }
}
