import { InputSample, type ButtonAction, type InputSource } from '../Input';

export interface TouchOptions {
  /** Finger travel in CSS pixels for full stick deflection. */
  stickRadius?: number;
  /** Radians of camera rotation per CSS pixel of drag on the right half. */
  lookSensitivity?: number;
  /**
   * When true the source handles raw touches on the attached element itself:
   * left half = floating move stick, right half = camera drag. On-screen buttons call
   * setButton()/tapButton(). Default true.
   */
  handleRawTouches?: boolean;
}

/**
 * Touch input. Works without any visible controls (floating stick on the left half, camera drag
 * on the right half); the on-screen controls UI drives the buttons through setButton()/tapButton()
 * and may read `stick` to draw the virtual stick.
 */
export class TouchSource implements InputSource {
  readonly id = 'touch';
  readonly kind = 'touch' as const;
  stickRadius: number;
  lookSensitivity: number;
  handleRawTouches: boolean;

  /** Live stick state for the on-screen controls to draw. Origin is in client pixels. */
  readonly stick = { active: false, originX: 0, originY: 0, x: 0, y: 0 };

  private readonly held = new Set<ButtonAction>();
  private readonly taps: ButtonAction[] = [];
  private stickTouchId: number | null = null;
  private lookTouchId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;
  private lookDX = 0;
  private lookDY = 0;
  private active = false;
  private readonly offs: Array<() => void> = [];

  constructor(options: TouchOptions = {}) {
    this.stickRadius = options.stickRadius ?? 56;
    this.lookSensitivity = options.lookSensitivity ?? 0.0065;
    this.handleRawTouches = options.handleRawTouches ?? true;
  }

  // ---- API for on-screen controls --------------------------------------------------------

  /** Sets the move stick directly: x = right, y = forward, each -1..1. */
  setStick(x: number, y: number): void {
    this.stick.x = x;
    this.stick.y = y;
    this.active = true;
  }

  setButton(action: ButtonAction, down: boolean): void {
    if (down) {
      if (!this.held.has(action)) this.taps.push(action);
      this.held.add(action);
    } else {
      this.held.delete(action);
    }
    this.active = true;
  }

  tapButton(action: ButtonAction): void {
    this.taps.push(action);
    this.active = true;
  }

  /** Adds a camera drag in CSS pixels. */
  addLookPixels(dx: number, dy: number): void {
    this.lookDX += dx;
    this.lookDY += dy;
    this.active = true;
  }

  // ---- InputSource -----------------------------------------------------------------------

  attach(target: HTMLElement): void {
    this.detach();
    const add = (type: string, fn: (e: TouchEvent) => void): void => {
      const opts: AddEventListenerOptions = { passive: false };
      target.addEventListener(type, fn as EventListener, opts);
      this.offs.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };
    add('touchstart', (e) => this.onStart(e, target));
    add('touchmove', (e) => this.onMove(e));
    add('touchend', (e) => this.onEnd(e));
    add('touchcancel', (e) => this.onEnd(e));
    // A touch anywhere on the page (a tap on a menu button too) makes touch the active device, so
    // the on-screen controls are there before the first touch on the game view.
    const doc = target.ownerDocument;
    const onAnyTouch = (): void => {
      this.active = true;
    };
    const opts: AddEventListenerOptions = { passive: true, capture: true };
    doc.addEventListener('touchstart', onAnyTouch, opts);
    this.offs.push(() => doc.removeEventListener('touchstart', onAnyTouch, opts));
  }

  detach(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.reset();
  }

  sample(out: InputSample, _dt: number): void {
    for (const a of this.held) out.hold(a);
    for (const a of this.taps) out.tap(a);
    this.taps.length = 0;
    out.moveX += this.stick.x;
    out.moveY += this.stick.y;
    out.lookX += this.lookDX * this.lookSensitivity;
    out.lookY += -this.lookDY * this.lookSensitivity;
    this.lookDX = 0;
    this.lookDY = 0;
    if (this.active) {
      out.activeDevice = 'touch';
      this.active = false;
    }
  }

  reset(): void {
    this.held.clear();
    this.taps.length = 0;
    this.stickTouchId = null;
    this.lookTouchId = null;
    this.stick.active = false;
    this.stick.x = this.stick.y = 0;
    this.lookDX = this.lookDY = 0;
  }

  private onStart(e: TouchEvent, target: HTMLElement): void {
    if (!this.handleRawTouches) return;
    const rect = target.getBoundingClientRect();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i] as Touch;
      const leftHalf = t.clientX - rect.left < rect.width * 0.5;
      if (leftHalf && this.stickTouchId === null) {
        this.stickTouchId = t.identifier;
        this.stick.active = true;
        this.stick.originX = t.clientX;
        this.stick.originY = t.clientY;
        this.stick.x = this.stick.y = 0;
      } else if (!leftHalf && this.lookTouchId === null) {
        this.lookTouchId = t.identifier;
        this.lookLastX = t.clientX;
        this.lookLastY = t.clientY;
      }
    }
    this.active = true;
    e.preventDefault();
  }

  private onMove(e: TouchEvent): void {
    if (!this.handleRawTouches) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i] as Touch;
      if (t.identifier === this.stickTouchId) {
        let dx = (t.clientX - this.stick.originX) / this.stickRadius;
        let dy = (t.clientY - this.stick.originY) / this.stickRadius;
        const len = Math.hypot(dx, dy);
        if (len > 1) {
          dx /= len;
          dy /= len;
        }
        this.stick.x = dx;
        this.stick.y = -dy;
      } else if (t.identifier === this.lookTouchId) {
        this.lookDX += t.clientX - this.lookLastX;
        this.lookDY += t.clientY - this.lookLastY;
        this.lookLastX = t.clientX;
        this.lookLastY = t.clientY;
      }
    }
    this.active = true;
    e.preventDefault();
  }

  private onEnd(e: TouchEvent): void {
    if (!this.handleRawTouches) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i] as Touch;
      if (t.identifier === this.stickTouchId) {
        this.stickTouchId = null;
        this.stick.active = false;
        this.stick.x = this.stick.y = 0;
      } else if (t.identifier === this.lookTouchId) {
        this.lookTouchId = null;
      }
    }
  }
}
