import type { QualityPreset } from '../core/SaveSystem';

export interface QualityGovernorOptions {
  /** Frames per second under which a frame counts as slow. Default 25. */
  minFps?: number;
  /** Seconds the frame rate has to stay slow before a step down. Default 3. */
  window?: number;
  /** Seconds ignored after a start or a step down: shaders compile, shadow maps are rebuilt. Default 2. */
  settle?: number;
}

const ORDER: readonly QualityPreset[] = ['low', 'medium', 'high'];

/** The preset one step cheaper, or null when there is none. */
export function cheaperPreset(preset: QualityPreset): QualityPreset | null {
  const i = ORDER.indexOf(preset);
  return i > 0 ? (ORDER[i - 1] as QualityPreset) : null;
}

/**
 * Watches the real frame time while the quality setting is "auto" and asks for a cheaper preset
 * when the game stays slow: a weak phone that was given "medium" must not sit at 15 fps for the
 * whole shift. It only ever steps down; the player raises quality in the settings.
 */
export class QualityGovernor {
  private readonly minFps: number;
  private readonly window: number;
  private readonly settle: number;
  private slowFor = 0;
  private settling: number;
  /** Smoothed frame time in seconds; 0 until the first sample. */
  private average = 0;

  constructor(options: QualityGovernorOptions = {}) {
    this.minFps = options.minFps ?? 25;
    this.window = options.window ?? 3;
    this.settle = options.settle ?? 2;
    this.settling = this.settle;
  }

  /** Smoothed frames per second (0 before the first sample). */
  get fps(): number {
    return this.average > 0 ? 1 / this.average : 0;
  }

  /** Forget what was measured (quality changed, a floor was loaded, the game was paused). */
  reset(): void {
    this.slowFor = 0;
    this.settling = this.settle;
    this.average = 0;
  }

  /**
   * One rendered frame of `frameDt` real seconds. Returns true when quality should go one step
   * down; the governor then starts measuring afresh.
   */
  sample(frameDt: number): boolean {
    if (!(frameDt > 0)) return false;
    // A stall this long is a tab switch or a debugger, not the frame rate.
    if (frameDt >= 0.25) {
      this.slowFor = 0;
      return false;
    }
    if (this.settling > 0) {
      this.settling -= frameDt;
      return false;
    }
    this.average = this.average === 0 ? frameDt : this.average + (frameDt - this.average) * 0.1;
    if (this.average * this.minFps > 1) this.slowFor += frameDt;
    else this.slowFor = 0;
    if (this.slowFor < this.window) return false;
    this.reset();
    return true;
  }
}
