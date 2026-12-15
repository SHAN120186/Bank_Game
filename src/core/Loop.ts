/**
 * Fixed-timestep simulation clock (60 Hz) decoupled from rendering.
 *
 * `advance(frameSeconds)` accumulates real time and runs zero or more fixed steps; the catch-up
 * is clamped so a long stall never causes a spiral of death. `stepSeconds()` runs the simulation
 * synchronously without any rendering (used by the debug/test API).
 */
export const FIXED_HZ = 60;
export const FIXED_DT = 1 / FIXED_HZ;

export interface FixedLoopOptions {
  /** Called once per fixed step with the constant dt. */
  step: (dt: number) => void;
  /** Fixed step in seconds. Default 1/60. */
  fixedDt?: number;
  /** Largest number of steps a single advance() may run. Default 5. */
  maxStepsPerAdvance?: number;
}

export class FixedLoop {
  readonly fixedDt: number;
  readonly maxStepsPerAdvance: number;
  private readonly stepFn: (dt: number) => void;
  private accumulator = 0;
  private _tick = 0;
  private _simTime = 0;
  private halted = false;
  /** Simulation speed multiplier applied to real time in advance(). 0 freezes the simulation. */
  timeScale = 1;

  constructor(options: FixedLoopOptions) {
    this.stepFn = options.step;
    this.fixedDt = options.fixedDt ?? FIXED_DT;
    this.maxStepsPerAdvance = options.maxStepsPerAdvance ?? 5;
  }

  /** Number of fixed steps simulated so far. */
  get tick(): number {
    return this._tick;
  }

  /** Simulated seconds so far (tick * fixedDt). */
  get simTime(): number {
    return this._simTime;
  }

  /** Fraction (0..1) of a fixed step accumulated but not yet simulated: the render interpolation factor. */
  get alpha(): number {
    return this.accumulator / this.fixedDt;
  }

  /**
   * Feeds real elapsed time. Runs as many fixed steps as fit, at most maxStepsPerAdvance;
   * surplus time beyond that is dropped. Returns the number of steps run.
   */
  advance(frameSeconds: number): number {
    if (!(frameSeconds > 0) || this.timeScale <= 0) return 0;
    this.accumulator += frameSeconds * this.timeScale;
    const maxAccum = this.fixedDt * this.maxStepsPerAdvance;
    if (this.accumulator > maxAccum) this.accumulator = maxAccum;
    let steps = 0;
    // The epsilon keeps 60 Hz displays from alternating 0/2 steps because of float drift.
    this.halted = false;
    while (this.accumulator >= this.fixedDt - 1e-9 && steps < this.maxStepsPerAdvance) {
      this.accumulator -= this.fixedDt;
      this.runStep();
      steps++;
      if (this.halted) {
        this.accumulator = 0;
        break;
      }
    }
    if (this.accumulator < 0) this.accumulator = 0;
    return steps;
  }

  /**
   * Runs round(seconds / fixedDt) steps immediately, stopping early if halt() is called from
   * inside a step. Returns the number of steps run.
   */
  stepSeconds(seconds: number): number {
    return this.stepTicks(Math.max(0, Math.round(seconds / this.fixedDt)));
  }

  /** Runs up to n steps immediately (fewer if halt() is called). Returns the number run. */
  stepTicks(n: number): number {
    this.halted = false;
    let steps = 0;
    for (let i = 0; i < n; i++) {
      this.runStep();
      steps++;
      if (this.halted) break;
    }
    return steps;
  }

  /** Call from inside a step to stop the advance()/stepSeconds() in progress (pause, state change). */
  halt(): void {
    this.halted = true;
  }

  /** Drops accumulated real time (call after a pause so the simulation does not jump). */
  resetAccumulator(): void {
    this.accumulator = 0;
  }

  private runStep(): void {
    this._tick++;
    this._simTime = this._tick * this.fixedDt;
    this.stepFn(this.fixedDt);
  }
}
