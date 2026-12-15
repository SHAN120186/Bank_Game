import { InputSample, type ButtonAction, type InputSource } from '../Input';

/** Standard-mapping gamepad button index to actions. */
export type GamepadBindings = Record<number, readonly ButtonAction[]>;

/**
 * Defaults (standard mapping): left stick move, right stick look,
 * A dash/confirm, B interact/cancel, X light attack, Y heavy attack, LB visor, RB sprint,
 * RT heavy attack, L3 sprint, Start pause, D-pad up/right/down/left = slots 1-4.
 */
export const DEFAULT_GAMEPAD_BINDINGS: GamepadBindings = {
  0: ['dash', 'confirm'],
  1: ['interact', 'cancel'],
  2: ['attackLight'],
  3: ['attackHeavy'],
  4: ['visor'],
  5: ['sprint'],
  7: ['attackHeavy'],
  9: ['pause'],
  10: ['sprint'],
  12: ['slot1'],
  15: ['slot2'],
  13: ['slot3'],
  14: ['slot4'],
};

export interface GamepadOptions {
  bindings?: GamepadBindings;
  /** Stick dead zone (0..1). */
  deadZone?: number;
  /** Right-stick look speed in radians per second at full deflection. */
  lookSpeed?: number;
  invertY?: boolean;
}

/** Gamepad API source. Polls navigator.getGamepads() on every sample; safe when the API is missing. */
export class GamepadSource implements InputSource {
  readonly id = 'gamepad';
  readonly kind = 'gamepad' as const;
  bindings: GamepadBindings;
  deadZone: number;
  lookSpeed: number;
  invertY: boolean;
  private readonly prevDown = new Set<number>();

  constructor(options: GamepadOptions = {}) {
    this.bindings = options.bindings ?? DEFAULT_GAMEPAD_BINDINGS;
    this.deadZone = options.deadZone ?? 0.18;
    this.lookSpeed = options.lookSpeed ?? 2.6;
    this.invertY = options.invertY ?? false;
  }

  sample(out: InputSample, dt: number): void {
    const pad = this.firstPad();
    if (!pad) {
      this.prevDown.clear();
      return;
    }
    let active = false;
    for (const key in this.bindings) {
      const index = Number(key);
      const button = pad.buttons[index];
      if (!button) continue;
      const down = button.pressed || button.value > 0.5;
      if (down) {
        const actions = this.bindings[index] as readonly ButtonAction[];
        for (const a of actions) out.hold(a);
        if (!this.prevDown.has(index)) for (const a of actions) out.tap(a);
        this.prevDown.add(index);
        active = true;
      } else {
        this.prevDown.delete(index);
      }
    }
    const lx = this.shape(pad.axes[0] ?? 0);
    const ly = this.shape(pad.axes[1] ?? 0);
    const rx = this.shape(pad.axes[2] ?? 0);
    const ry = this.shape(pad.axes[3] ?? 0);
    if (lx !== 0 || ly !== 0) {
      out.moveX += lx;
      out.moveY += -ly;
      active = true;
    }
    if (rx !== 0 || ry !== 0) {
      out.lookX += rx * this.lookSpeed * dt;
      out.lookY += -ry * this.lookSpeed * 0.7 * dt * (this.invertY ? -1 : 1);
      active = true;
    }
    if (active) out.activeDevice = 'gamepad';
  }

  reset(): void {
    this.prevDown.clear();
  }

  private firstPad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
    let pads: ReturnType<Navigator['getGamepads']>;
    try {
      pads = navigator.getGamepads();
    } catch {
      return null; // blocked by permissions policy inside a frame
    }
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  /** Dead zone with rescale so the response starts at 0 right past the dead zone. */
  private shape(v: number): number {
    const a = Math.abs(v);
    if (a <= this.deadZone) return 0;
    return Math.sign(v) * Math.min(1, (a - this.deadZone) / (1 - this.deadZone));
  }
}
