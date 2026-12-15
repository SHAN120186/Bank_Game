import { InputSample, type ButtonAction, type InputSource } from '../Input';

/** Key (KeyboardEvent.code) or mouse button ("Mouse0" left, "Mouse1" middle, "Mouse2" right) to actions. */
export type KeyBindings = Record<string, readonly ButtonAction[]>;

/** Defaults from the brief: WASD/arrows, Shift, Space, Q, E, LMB/J, RMB/K, 1-4, Esc/P. */
export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  KeyW: ['moveForward'],
  ArrowUp: ['moveForward'],
  KeyS: ['moveBack'],
  ArrowDown: ['moveBack'],
  KeyA: ['moveLeft'],
  ArrowLeft: ['moveLeft'],
  KeyD: ['moveRight'],
  ArrowRight: ['moveRight'],
  ShiftLeft: ['sprint'],
  ShiftRight: ['sprint'],
  Space: ['dash'],
  KeyQ: ['visor'],
  KeyE: ['interact'],
  KeyJ: ['attackLight'],
  Mouse0: ['attackLight'],
  KeyK: ['attackHeavy'],
  Mouse2: ['attackHeavy'],
  Digit1: ['slot1'],
  Digit2: ['slot2'],
  Digit3: ['slot3'],
  Digit4: ['slot4'],
  Numpad1: ['slot1'],
  Numpad2: ['slot2'],
  Numpad3: ['slot3'],
  Numpad4: ['slot4'],
  Escape: ['pause', 'cancel'],
  KeyP: ['pause'],
  Enter: ['confirm'],
  NumpadEnter: ['confirm'],
  Backspace: ['cancel'],
};

export interface KeyboardMouseOptions {
  bindings?: KeyBindings;
  /** Radians of camera rotation per pixel of mouse drag. */
  lookSensitivity?: number;
  /** Invert vertical look. */
  invertY?: boolean;
}

function isTextEntry(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

function isFocusableControl(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return el.tagName === 'BUTTON' || el.tagName === 'A';
}

/**
 * Keyboard + mouse. The camera orbits while any mouse button is dragged on the game canvas
 * (no pointer lock needed); when pointer lock happens to be active, plain mouse movement orbits.
 * Mouse buttons also act as attack buttons, so a quick click attacks and a drag turns the camera.
 */
export class KeyboardMouseSource implements InputSource {
  readonly id = 'keyboard-mouse';
  readonly kind = 'keyboard' as const;
  bindings: KeyBindings;
  lookSensitivity: number;
  invertY: boolean;

  private readonly downCodes = new Set<string>();
  private readonly tapQueue: ButtonAction[] = [];
  private lookDX = 0;
  private lookDY = 0;
  private wheel = 0;
  private dragging = false;
  private active = false;
  private target: HTMLElement | null = null;
  private readonly offs: Array<() => void> = [];

  constructor(options: KeyboardMouseOptions = {}) {
    this.bindings = options.bindings ?? DEFAULT_KEY_BINDINGS;
    this.lookSensitivity = options.lookSensitivity ?? 0.0042;
    this.invertY = options.invertY ?? false;
  }

  attach(target: HTMLElement): void {
    this.detach();
    this.target = target;
    const win = target.ownerDocument.defaultView;
    if (!win) return;
    const doc = target.ownerDocument;
    const add = <K extends keyof WindowEventMap>(
      el: Window | HTMLElement | Document,
      type: K | string,
      fn: (e: never) => void,
      opts?: AddEventListenerOptions,
    ): void => {
      el.addEventListener(type, fn as EventListener, opts);
      this.offs.push(() => el.removeEventListener(type, fn as EventListener, opts));
    };

    add(win, 'keydown', (e: KeyboardEvent) => this.onKey(e, true));
    add(win, 'keyup', (e: KeyboardEvent) => this.onKey(e, false));
    add(win, 'blur', () => this.reset());
    add(doc, 'visibilitychange', () => {
      if (doc.hidden) this.reset();
    });
    add(target, 'mousedown', (e: MouseEvent) => this.onMouseButton(e, true));
    add(win, 'mouseup', (e: MouseEvent) => this.onMouseButton(e, false));
    add(win, 'mousemove', (e: MouseEvent) => this.onMouseMove(e));
    add(target, 'contextmenu', (e: Event) => e.preventDefault());
    add(target, 'wheel', (e: WheelEvent) => {
      this.wheel += e.deltaY < 0 ? 1 : e.deltaY > 0 ? -1 : 0;
      this.active = true;
      e.preventDefault();
    }, { passive: false });
  }

  detach(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.target = null;
    this.reset();
  }

  sample(out: InputSample, _dt: number): void {
    for (const code of this.downCodes) {
      const actions = this.bindings[code];
      if (!actions) continue;
      for (const a of actions) out.hold(a);
    }
    for (const a of this.tapQueue) out.tap(a);
    this.tapQueue.length = 0;
    out.lookX += this.lookDX * this.lookSensitivity;
    out.lookY += -this.lookDY * this.lookSensitivity * (this.invertY ? -1 : 1);
    out.zoom += this.wheel;
    this.lookDX = 0;
    this.lookDY = 0;
    this.wheel = 0;
    if (this.active) {
      out.activeDevice = 'keyboard';
      this.active = false;
    }
  }

  reset(): void {
    this.downCodes.clear();
    this.tapQueue.length = 0;
    this.lookDX = this.lookDY = 0;
    this.wheel = 0;
    this.dragging = false;
  }

  /**
   * Optional comfort feature. Must be called from inside a user gesture (click/key handler).
   * A refusal (sandboxed iframe, browser policy) is swallowed: the game works without it.
   */
  requestPointerLock(): void {
    const el = this.target;
    if (!el || typeof el.requestPointerLock !== 'function') return;
    try {
      const result = el.requestPointerLock() as unknown;
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      /* not available here */
    }
  }

  private pointerLocked(): boolean {
    const el = this.target;
    return !!el && el.ownerDocument.pointerLockElement === el;
  }

  private onKey(e: KeyboardEvent, down: boolean): void {
    if (isTextEntry(e.target)) return;
    const actions = this.bindings[e.code];
    if (!actions) return;
    if (!down) {
      this.downCodes.delete(e.code);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Let Enter/Space activate a focused DOM button instead of leaking into gameplay.
    if (isFocusableControl(e.target) && (e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter')) return;
    e.preventDefault();
    this.active = true;
    if (e.repeat || this.downCodes.has(e.code)) return;
    this.downCodes.add(e.code);
    for (const a of actions) this.tapQueue.push(a);
  }

  private onMouseButton(e: MouseEvent, down: boolean): void {
    const code = `Mouse${e.button}`;
    if (down) {
      this.dragging = true;
      this.active = true;
      const win = this.target?.ownerDocument.defaultView;
      try {
        win?.focus();
      } catch {
        /* focus can be refused inside a frame */
      }
      if (!this.downCodes.has(code)) {
        this.downCodes.add(code);
        const actions = this.bindings[code];
        if (actions) for (const a of actions) this.tapQueue.push(a);
      }
      if (e.button === 1) e.preventDefault();
    } else {
      this.downCodes.delete(code);
      if (e.buttons === 0) this.dragging = false;
    }
  }

  private onMouseMove(e: MouseEvent): void {
    if (!(this.dragging || this.pointerLocked())) return;
    if (this.dragging && e.buttons === 0) {
      // The button was released outside the window.
      this.dragging = false;
      this.downCodes.delete('Mouse0');
      this.downCodes.delete('Mouse1');
      this.downCodes.delete('Mouse2');
      return;
    }
    this.lookDX += e.movementX || 0;
    this.lookDY += e.movementY || 0;
  }
}
