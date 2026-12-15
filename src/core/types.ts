/** Small shared value types. World space: X east, Y up, Z south; the floor is the XZ plane. */

/** A point or direction on the floor plane. */
export interface Vec2 {
  x: number;
  z: number;
}

/** A point in world space. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Calling a disposer undoes the registration that returned it. Safe to call more than once. */
export type Disposer = () => void;

export type Lang = 'ru' | 'en' | 'uz';
export const LANGS: readonly Lang[] = ['ru', 'en', 'uz'];
export const DEFAULT_LANG: Lang = 'ru';

/**
 * Facing convention used everywhere: a yaw angle in radians, 0 looks along +Z,
 * positive turns towards +X. forward = (sin(yaw), cos(yaw)). It equals Object3D.rotation.y
 * for a model authored looking along +Z.
 */
export function yawToDir(yaw: number, out: Vec2): Vec2 {
  out.x = Math.sin(yaw);
  out.z = Math.cos(yaw);
  return out;
}

export function dirToYaw(x: number, z: number): number {
  return Math.atan2(x, z);
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Wraps an angle to (-PI, PI]. */
export function wrapAngle(a: number): number {
  const twoPi = Math.PI * 2;
  a = a % twoPi;
  if (a > Math.PI) a -= twoPi;
  else if (a <= -Math.PI) a += twoPi;
  return a;
}

/** Shortest signed difference b - a, in (-PI, PI]. */
export function angleDelta(a: number, b: number): number {
  return wrapAngle(b - a);
}

/** Moves angle a towards b by at most maxStep (radians). */
export function approachAngle(a: number, b: number, maxStep: number): number {
  const d = angleDelta(a, b);
  if (Math.abs(d) <= maxStep) return b;
  return wrapAngle(a + Math.sign(d) * maxStep);
}

/** Moves a towards b by at most maxStep. */
export function approach(a: number, b: number, maxStep: number): number {
  if (a < b) return Math.min(b, a + maxStep);
  return Math.max(b, a - maxStep);
}

/** Frame-rate independent exponential smoothing factor: lerp(a, b, damp(lambda, dt)). */
export function damp(lambda: number, dt: number): number {
  return 1 - Math.exp(-lambda * dt);
}
