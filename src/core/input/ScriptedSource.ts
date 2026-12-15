import { InputSample, isButtonAction, type AxisAction, type ButtonAction, type InputSource } from '../Input';

/**
 * Input source driven by code: tests, the window.__FT__ debug API, replays, tutorials.
 *
 *   scripted.hold('moveForward');   // stays down until release()
 *   scripted.press('dash');         // one tap: a press edge on the next update
 *   scripted.setAxis('move', 0, 1); // analog value that stays until changed
 *   scripted.addLook(0.2, 0);       // one-shot look delta (radians) for the next update
 */
export class ScriptedSource implements InputSource {
  readonly id: string;
  readonly kind = 'script' as const;
  private readonly heldActions = new Set<ButtonAction>();
  private readonly taps = new Set<ButtonAction>();
  private moveX = 0;
  private moveY = 0;
  private lookRateX = 0;
  private lookRateY = 0;
  private lookOnceX = 0;
  private lookOnceY = 0;
  private zoomOnce = 0;

  constructor(id = 'script') {
    this.id = id;
  }

  press(action: ButtonAction): void {
    ScriptedSource.check(action);
    this.taps.add(action);
  }

  hold(action: ButtonAction): void {
    ScriptedSource.check(action);
    this.heldActions.add(action);
  }

  release(action: ButtonAction): void {
    ScriptedSource.check(action);
    this.heldActions.delete(action);
  }

  releaseAll(): void {
    this.heldActions.clear();
    this.taps.clear();
    this.moveX = this.moveY = 0;
    this.lookRateX = this.lookRateY = 0;
    this.lookOnceX = this.lookOnceY = 0;
    this.zoomOnce = 0;
  }

  /** `move`: x = right, y = forward (-1..1), persistent. `look`: radians per second, persistent. */
  setAxis(axis: AxisAction, x: number, y: number): void {
    if (axis === 'move') {
      this.moveX = x;
      this.moveY = y;
    } else {
      this.lookRateX = x;
      this.lookRateY = y;
    }
  }

  /** One-shot look delta in radians applied on the next update. */
  addLook(x: number, y: number): void {
    this.lookOnceX += x;
    this.lookOnceY += y;
  }

  addZoom(steps: number): void {
    this.zoomOnce += steps;
  }

  isHeld(action: ButtonAction): boolean {
    return this.heldActions.has(action);
  }

  sample(out: InputSample, dt: number): void {
    for (const a of this.heldActions) out.hold(a);
    for (const a of this.taps) out.tap(a);
    this.taps.clear();
    out.moveX += this.moveX;
    out.moveY += this.moveY;
    out.lookX += this.lookRateX * dt + this.lookOnceX;
    out.lookY += this.lookRateY * dt + this.lookOnceY;
    out.zoom += this.zoomOnce;
    this.lookOnceX = this.lookOnceY = 0;
    this.zoomOnce = 0;
  }

  reset(): void {
    this.releaseAll();
  }

  private static check(action: ButtonAction): void {
    if (!isButtonAction(action)) throw new Error(`ScriptedSource: unknown action "${String(action)}"`);
  }
}
