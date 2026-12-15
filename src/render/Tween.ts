import type { Disposer } from '../core/types';

/** Easing functions, t in 0..1. */
export const Ease = {
  linear: (t: number): number => t,
  inQuad: (t: number): number => t * t,
  outQuad: (t: number): number => 1 - (1 - t) * (1 - t),
  inOutQuad: (t: number): number => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  outCubic: (t: number): number => 1 - Math.pow(1 - t, 3),
  inCubic: (t: number): number => t * t * t,
  inOutCubic: (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outBack: (t: number): number => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  outElastic: (t: number): number =>
    t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1,
  /** Smoothstep. */
  smooth: (t: number): number => t * t * (3 - 2 * t),
} as const;
export type EaseFn = (t: number) => number;

interface ActiveTween {
  elapsed: number;
  delay: number;
  duration: number;
  ease: EaseFn;
  onUpdate: (value: number) => void;
  onDone?: () => void;
  dead: boolean;
}

export interface TweenOptions {
  ease?: EaseFn;
  delay?: number;
  onDone?: () => void;
}

/**
 * Tiny tween runner (the DOTween stand-in). `update(dt)` is driven by the game with the visual
 * frame dt, so tweens freeze while the game is paused.
 *
 *   ctx.tweens.to(0.3, (t) => { door.position.x = lerp(0, 1.2, t); }, { ease: Ease.outCubic });
 */
export class TweenRunner {
  private readonly active: ActiveTween[] = [];

  /** Runs `onUpdate` with the eased 0..1 value for `duration` seconds. Returns a canceller. */
  to(duration: number, onUpdate: (value: number) => void, options: TweenOptions = {}): Disposer {
    const tween: ActiveTween = {
      elapsed: 0,
      delay: options.delay ?? 0,
      duration: Math.max(1e-4, duration),
      ease: options.ease ?? Ease.outCubic,
      onUpdate,
      onDone: options.onDone,
      dead: false,
    };
    this.active.push(tween);
    return () => {
      tween.dead = true;
    };
  }

  update(dt: number): void {
    if (this.active.length === 0) return;
    for (let i = 0; i < this.active.length; i++) {
      const t = this.active[i] as ActiveTween;
      if (t.dead) continue;
      if (t.delay > 0) {
        t.delay -= dt;
        continue;
      }
      t.elapsed += dt;
      const k = Math.min(1, t.elapsed / t.duration);
      t.onUpdate(t.ease(k));
      if (k >= 1) {
        t.dead = true;
        t.onDone?.();
      }
    }
    let w = 0;
    for (let r = 0; r < this.active.length; r++) {
      const t = this.active[r] as ActiveTween;
      if (!t.dead) this.active[w++] = t;
    }
    this.active.length = w;
  }

  clear(): void {
    this.active.length = 0;
  }
}
