/**
 * Procedural animation library for the low-poly character rig.
 *
 * An animation is a pure function that writes joint angles into a Pose for a given time.
 * The rig evaluates the current animation every frame and cross-fades from the pose it had when
 * the animation started, so any animation can interrupt any other without popping.
 *
 * Angle conventions (the rig faces +Z, +X is the character's LEFT, +Y is up):
 *   limbs hang along -Y. shoulder/hip x < 0 swings the limb FORWARD, x > 0 backward.
 *   shoulderL z > 0 / shoulderR z < 0 lifts the arm sideways. elbow x < 0 bends it.
 *   knee x > 0 bends it. foot x > 0 points the toes down.
 *   spine/chest/neck/head x > 0 leans FORWARD, y > 0 turns to the LEFT, z > 0 tilts to the RIGHT.
 *   rootPitch > 0 tips the whole body forward (face down at PI/2), < 0 backward (on the back).
 */
export const JOINTS = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'shoulderL',
  'elbowL',
  'handL',
  'shoulderR',
  'elbowR',
  'handR',
  'hipL',
  'kneeL',
  'footL',
  'hipR',
  'kneeR',
  'footR',
] as const;
export type JointName = (typeof JOINTS)[number];

const J: Record<JointName, number> = Object.create(null) as Record<JointName, number>;
JOINTS.forEach((name, i) => {
  J[name] = i * 3;
});
const ROOT = JOINTS.length * 3;
/** Number of float channels in a pose. */
export const POSE_SIZE = ROOT + 7;

/** A full-body pose: three Euler angles (XYZ order) per joint plus root offsets. */
export class Pose {
  readonly data = new Float32Array(POSE_SIZE);

  reset(): this {
    this.data.fill(0);
    return this;
  }

  /** Sets the rotation of a joint in radians. */
  rot(joint: JointName, x: number, y = 0, z = 0): this {
    const i = J[joint];
    this.data[i] = x;
    this.data[i + 1] = y;
    this.data[i + 2] = z;
    return this;
  }

  /** Adds to the rotation of a joint. */
  add(joint: JointName, x: number, y = 0, z = 0): this {
    const i = J[joint];
    this.data[i] = (this.data[i] as number) + x;
    this.data[i + 1] = (this.data[i + 1] as number) + y;
    this.data[i + 2] = (this.data[i + 2] as number) + z;
    return this;
  }

  getX(joint: JointName): number {
    return this.data[J[joint]] as number;
  }
  getY(joint: JointName): number {
    return this.data[J[joint] + 1] as number;
  }
  getZ(joint: JointName): number {
    return this.data[J[joint] + 2] as number;
  }

  /** Height of the whole body above the floor (lying poses lift the back off the ground plane). */
  get rootY(): number {
    return this.data[ROOT] as number;
  }
  set rootY(v: number) {
    this.data[ROOT] = v;
  }
  /** Whole-body pitch about the feet. */
  get rootPitch(): number {
    return this.data[ROOT + 1] as number;
  }
  set rootPitch(v: number) {
    this.data[ROOT + 1] = v;
  }
  /** Whole-body roll about the feet. */
  get rootRoll(): number {
    return this.data[ROOT + 2] as number;
  }
  set rootRoll(v: number) {
    this.data[ROOT + 2] = v;
  }
  /** Extra yaw on top of the facing set by gameplay. */
  get rootYaw(): number {
    return this.data[ROOT + 3] as number;
  }
  set rootYaw(v: number) {
    this.data[ROOT + 3] = v;
  }
  /** Pelvis offset from its rest position (metres, in body space). */
  get hipsX(): number {
    return this.data[ROOT + 4] as number;
  }
  set hipsX(v: number) {
    this.data[ROOT + 4] = v;
  }
  get hipsY(): number {
    return this.data[ROOT + 5] as number;
  }
  set hipsY(v: number) {
    this.data[ROOT + 5] = v;
  }
  get hipsZ(): number {
    return this.data[ROOT + 6] as number;
  }
  set hipsZ(v: number) {
    this.data[ROOT + 6] = v;
  }

  copy(other: Pose): this {
    this.data.set(other.data);
    return this;
  }

  /** this = lerp(a, b, t) per channel. */
  lerpPoses(a: Pose, b: Pose, t: number): this {
    const d = this.data;
    const da = a.data;
    const db = b.data;
    for (let i = 0; i < POSE_SIZE; i++) d[i] = (da[i] as number) + ((db[i] as number) - (da[i] as number)) * t;
    return this;
  }
}

/** Inputs an animation may use. */
export interface AnimContext {
  /** Seconds since the animation started. */
  time: number;
  /** Normalised progress 0..1 (time / duration; wraps for loops). */
  u: number;
  /** Locomotion cycle phase in radians; advances with distance travelled. */
  phase: number;
  /** Current speed on the floor plane, m/s. */
  speed: number;
  /** True when the right hand carries a prop (briefcase, bat). */
  holding: boolean;
  /** Stable per-character number 0..1 to de-synchronise idle motion in a crowd. */
  seed: number;
}

export interface CharacterAnimation {
  readonly id: string;
  /** Loops forever (idle, run) or plays once. */
  readonly loop: boolean;
  /** Default length in seconds (loop period for loops). play() can override it. */
  readonly duration: number;
  /** Default cross-fade time in seconds. */
  readonly fade?: number;
  /** One-shots: animation to continue with when finished. Omit to hold the last pose. */
  readonly next?: string;
  evaluate(pose: Pose, a: AnimContext): void;
}

/**
 * Normalised hit windows of the attack animations: the strike is visually "live" between
 * hitStart and hitEnd (fractions of the animation duration). Combat code should place its
 * damage frame inside this window.
 */
export const ATTACK_ANIM_WINDOWS = {
  attackLight1: { hitStart: 0.24, hitEnd: 0.5 },
  attackLight2: { hitStart: 0.24, hitEnd: 0.5 },
  attackLight3: { hitStart: 0.32, hitEnd: 0.58 },
  attackHeavy: { hitStart: 0.46, hitEnd: 0.66 },
} as const;

// ---- helpers ---------------------------------------------------------------------------------

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
/** Smoothstep from 0 at a to 1 at b. */
function ss(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
const PI = Math.PI;
const HALF_PI = Math.PI / 2;

function breathing(pose: Pose, a: AnimContext, amount = 1): void {
  const b = Math.sin((a.time + a.seed * 5) * 1.7) * amount;
  pose.add('chest', b * 0.022, 0, 0);
  pose.add('shoulderL', 0, 0, b * 0.012);
  pose.add('shoulderR', 0, 0, -b * 0.012);
  pose.add('head', -b * 0.012, 0, 0);
}

/** Relaxed arms; the right arm hangs straighter when it carries something. */
function restArms(pose: Pose, a: AnimContext): void {
  pose.rot('shoulderL', 0.04, 0, 0.09);
  pose.rot('elbowL', -0.18);
  pose.rot('shoulderR', a.holding ? 0.02 : 0.04, 0, a.holding ? -0.05 : -0.09);
  pose.rot('elbowR', a.holding ? -0.06 : -0.18);
}

/** Shared walk/run cycle. k: 0.3 walk, 1 run, 1.35 sprint. */
function locomotion(pose: Pose, a: AnimContext, k: number): void {
  const ph = a.phase;
  const s = Math.sin(ph);
  const c = Math.cos(ph);
  const run = clamp01((k - 0.3) / 0.7);
  const sprint = clamp01((k - 1) / 0.35);
  const stride = mix(0.46, 0.86, run) + sprint * 0.16;
  const kneeAmp = mix(0.75, 1.5, run) + sprint * 0.2;
  const lean = mix(0.05, 0.2, run) + sprint * 0.12;
  const armSwing = mix(0.42, 0.95, run) + sprint * 0.15;
  const elbow = mix(0.3, 1.35, run);
  const twist = mix(0.07, 0.16, run);

  // Legs: the left thigh is forward when s > 0. The knee folds while the leg swings forward.
  pose.rot('hipL', -stride * s - lean * 0.35, 0, 0.02);
  pose.rot('hipR', stride * s - lean * 0.35, 0, -0.02);
  const swingL = Math.max(0, c);
  const swingR = Math.max(0, -c);
  pose.rot('kneeL', 0.12 + kneeAmp * swingL * swingL + 0.2 * Math.max(0, s) * run);
  pose.rot('kneeR', 0.12 + kneeAmp * swingR * swingR + 0.2 * Math.max(0, -s) * run);
  pose.rot('footL', 0.45 * Math.max(0, -s) - 0.2 * Math.max(0, s));
  pose.rot('footR', 0.45 * Math.max(0, s) - 0.2 * Math.max(0, -s));

  // Arms swing opposite to the legs; the carrying arm swings less and stays straighter.
  const carry = a.holding ? 0.4 : 1;
  pose.rot('shoulderL', armSwing * s + 0.05, 0, 0.1);
  pose.rot('elbowL', -(elbow + 0.25 * Math.max(0, -s) * run));
  pose.rot('shoulderR', -armSwing * s * carry + 0.05, 0, a.holding ? -0.07 : -0.1);
  pose.rot('elbowR', a.holding ? -mix(0.1, 0.45, run) : -(elbow + 0.25 * Math.max(0, s) * run));

  pose.rot('spine', lean * 0.6, -twist * 0.5 * s, 0);
  pose.rot('chest', lean * 0.4, twist * s, 0);
  pose.rot('hips', 0, -twist * 0.6 * s, 0.035 * s);
  pose.rot('neck', -lean * 0.35, 0, 0);
  pose.rot('head', -lean * 0.3, -twist * 0.5 * s, 0);
  pose.hipsY = -mix(0.012, 0.045, run) + mix(0.014, 0.038, run) * Math.cos(2 * ph);
  pose.rootPitch = sprint * 0.05;
}

// ---- built-in animations -----------------------------------------------------------------------

function idle(pose: Pose, a: AnimContext): void {
  restArms(pose, a);
  const sway = Math.sin((a.time + a.seed * 9) * 0.6);
  pose.rot('hips', 0, 0, sway * 0.012);
  pose.rot('spine', 0.02, 0, -sway * 0.012);
  pose.rot('hipL', -0.02, 0, 0.035);
  pose.rot('hipR', -0.02, 0, -0.035);
  pose.rot('kneeL', 0.04);
  pose.rot('kneeR', 0.04);
  pose.rot('head', 0, Math.sin((a.time + a.seed * 3) * 0.37) * 0.06, 0);
  breathing(pose, a);
}

function walk(pose: Pose, a: AnimContext): void {
  locomotion(pose, a, 0.3);
}

function run(pose: Pose, a: AnimContext): void {
  // Blend the cycle with the real speed so a hero pushing against a wall does not run on the spot.
  locomotion(pose, a, clamp01(a.speed / 6.5) * 0.7 + 0.3);
}

function sprint(pose: Pose, a: AnimContext): void {
  locomotion(pose, a, 1.35);
}

function dash(pose: Pose, a: AnimContext): void {
  const k = ss(0, 0.25, a.u);
  pose.rootPitch = 0.3 * k;
  pose.hipsY = -0.14 * k;
  pose.rot('spine', 0.32 * k);
  pose.rot('chest', 0.2 * k, -0.25 * k, 0);
  pose.rot('neck', -0.3 * k);
  pose.rot('head', -0.25 * k);
  pose.rot('shoulderL', 0.95 * k, 0, 0.3 * k);
  pose.rot('elbowL', -0.35 * k);
  pose.rot('shoulderR', (a.holding ? 0.7 : 0.95) * k, 0, -0.3 * k);
  pose.rot('elbowR', -0.3 * k);
  pose.rot('hipL', -1.05 * k);
  pose.rot('kneeL', 1.0 * k);
  pose.rot('footL', -0.2 * k);
  pose.rot('hipR', 0.55 * k);
  pose.rot('kneeR', 0.35 * k);
  pose.rot('footR', 0.5 * k);
}

/** Right-to-left horizontal swing with the right hand. */
function attackLight1(pose: Pose, a: AnimContext): void {
  const u = a.u;
  const w = ss(0, 0.22, u);
  const st = ss(0.22, 0.46, u);
  const r = ss(0.58, 1, u);
  const twist = -0.75 * w + 1.6 * st - 0.85 * r;
  pose.rot('spine', 0.1 * w + 0.12 * st - 0.2 * r, twist * 0.45, 0);
  pose.rot('chest', 0.06 * st, twist * 0.55, 0);
  pose.rot('hips', 0, twist * 0.15, 0);
  pose.rot('head', 0, -twist * 0.55, 0);
  pose.rot('shoulderR', mix(mix(0.04, 0.7, w), -1.15, st) * (1 - r), 0, mix(mix(-0.09, -1.25, w), -0.75, st) * (1 - r) - 0.09 * r);
  pose.rot('elbowR', mix(mix(-0.1, -1.0, w), -0.12, st) * (1 - r) - 0.1 * r);
  pose.rot('handR', 0, 0, -0.3 * st * (1 - r));
  pose.rot('shoulderL', -0.5 * w * (1 - r) + 0.04 * r, 0, 0.25 * w * (1 - r) + 0.09 * r);
  pose.rot('elbowL', -1.3 * w * (1 - r) - 0.18 * r);
  const step = st * (1 - r);
  pose.rot('hipL', -0.45 * step - 0.02);
  pose.rot('kneeL', 0.4 * step + 0.05);
  pose.rot('hipR', 0.3 * step - 0.02);
  pose.rot('kneeR', 0.25 * step + 0.05);
  pose.hipsY = -0.05 * w * (1 - r) - 0.03 * step;
}

/** Left-to-right backhand. */
function attackLight2(pose: Pose, a: AnimContext): void {
  const u = a.u;
  const w = ss(0, 0.22, u);
  const st = ss(0.22, 0.46, u);
  const r = ss(0.58, 1, u);
  const twist = 0.8 * w - 1.65 * st + 0.85 * r;
  pose.rot('spine', 0.12 * w + 0.08 * st - 0.2 * r, twist * 0.45, 0);
  pose.rot('chest', 0.05 * st, twist * 0.55, 0);
  pose.rot('hips', 0, twist * 0.15, 0);
  pose.rot('head', 0, -twist * 0.55, 0);
  // Arm starts folded across the body, then whips out to the right.
  pose.rot('shoulderR', mix(mix(0.04, -1.2, w), -1.0, st) * (1 - r), 0, mix(mix(-0.09, 0.55, w), -1.3, st) * (1 - r) - 0.09 * r);
  pose.rot('elbowR', mix(mix(-0.1, -1.5, w), -0.1, st) * (1 - r) - 0.1 * r);
  pose.rot('handR', 0, 0, 0.3 * st * (1 - r));
  pose.rot('shoulderL', 0.35 * w * (1 - r) + 0.04 * r, 0, 0.4 * st * (1 - r) + 0.09 * r);
  pose.rot('elbowL', -0.9 * w * (1 - r) - 0.18 * r);
  const step = st * (1 - r);
  pose.rot('hipR', -0.45 * step - 0.02);
  pose.rot('kneeR', 0.4 * step + 0.05);
  pose.rot('hipL', 0.3 * step - 0.02);
  pose.rot('kneeL', 0.25 * step + 0.05);
  pose.hipsY = -0.05 * w * (1 - r) - 0.03 * step;
}

/** Overhead finisher: up, then down in front. */
function attackLight3(pose: Pose, a: AnimContext): void {
  const u = a.u;
  const w = ss(0, 0.3, u);
  const st = ss(0.3, 0.52, u);
  const r = ss(0.66, 1, u);
  pose.rot('spine', (-0.22 * w + 0.62 * st) * (1 - r), 0, 0);
  pose.rot('chest', (-0.12 * w + 0.3 * st) * (1 - r), -0.25 * w * (1 - st), 0);
  pose.rot('head', (0.1 * w - 0.35 * st) * (1 - r), 0, 0);
  pose.rot('shoulderR', mix(mix(0.04, -2.85, w), -0.95, st) * (1 - r) + 0.04 * r, 0, mix(-0.09, -0.3, w) * (1 - r) - 0.09 * r);
  pose.rot('elbowR', mix(mix(-0.1, -0.9, w), -0.1, st) * (1 - r) - 0.1 * r);
  pose.rot('shoulderL', mix(mix(0.04, -2.3, w), -0.8, st) * (1 - r) + 0.04 * r, 0, mix(0.09, 0.25, w) * (1 - r) + 0.09 * r);
  pose.rot('elbowL', mix(mix(-0.18, -1.1, w), -0.3, st) * (1 - r) - 0.18 * r);
  const crouch = st * (1 - r);
  pose.rot('hipL', -0.55 * crouch - 0.02);
  pose.rot('kneeL', 0.75 * crouch + 0.05);
  pose.rot('hipR', -0.1 * crouch + 0.2 * w * (1 - st) - 0.02);
  pose.rot('kneeR', 0.6 * crouch + 0.05);
  pose.rootY = 0.07 * w * (1 - st);
  pose.hipsY = -0.12 * crouch;
}

/** Heavy smash: long visible wind-up, explosive strike, slow recovery. */
function attackHeavy(pose: Pose, a: AnimContext): void {
  const u = a.u;
  const w = ss(0, 0.42, u);
  const st = ss(0.44, 0.6, u);
  const r = ss(0.7, 1, u);
  const twist = -1.05 * w + 2.0 * st - 0.95 * r;
  pose.rot('spine', (0.18 * w + 0.4 * st) * (1 - r), twist * 0.45, 0);
  pose.rot('chest', (0.05 * w + 0.22 * st) * (1 - r), twist * 0.55, 0);
  pose.rot('hips', 0, twist * 0.2, 0);
  pose.rot('head', -0.15 * st * (1 - r), -twist * 0.6, 0);
  pose.rot('shoulderR', mix(mix(0.04, 0.55, w), -1.55, st) * (1 - r) + 0.04 * r, 0, mix(mix(-0.09, -1.5, w), -0.35, st) * (1 - r) - 0.09 * r);
  pose.rot('elbowR', mix(mix(-0.1, -1.7, w), -0.08, st) * (1 - r) - 0.1 * r);
  pose.rot('shoulderL', mix(mix(0.04, -1.25, w), -1.3, st) * (1 - r) + 0.04 * r, 0, mix(mix(0.09, -0.55, w), 0.25, st) * (1 - r) + 0.09 * r);
  pose.rot('elbowL', mix(mix(-0.18, -1.55, w), -0.25, st) * (1 - r) - 0.18 * r);
  const lunge = st * (1 - r);
  const coil = w * (1 - st);
  pose.rot('hipL', -0.8 * lunge - 0.25 * coil - 0.02);
  pose.rot('kneeL', 0.7 * lunge + 0.55 * coil + 0.05);
  pose.rot('hipR', 0.45 * lunge - 0.3 * coil - 0.02);
  pose.rot('kneeR', 0.3 * lunge + 0.6 * coil + 0.05);
  pose.rot('footR', 0.4 * lunge);
  pose.hipsY = -0.16 * coil - 0.1 * lunge;
  pose.rootPitch = 0.08 * lunge;
}

function hit(pose: Pose, a: AnimContext): void {
  restArms(pose, a);
  const k = Math.sin(clamp01(a.u * 4) * HALF_PI) * (1 - a.u) * (1 - a.u * 0.3);
  pose.add('spine', -0.42 * k, 0.15 * k, 0);
  pose.add('chest', -0.2 * k);
  pose.add('head', -0.35 * k, 0, 0.1 * k);
  pose.add('shoulderL', 0.35 * k, 0, 0.55 * k);
  pose.add('shoulderR', 0.35 * k, 0, -0.55 * k);
  pose.add('elbowL', -0.5 * k);
  pose.add('elbowR', -0.5 * k);
  pose.rot('hipL', 0.12 * k);
  pose.rot('hipR', -0.25 * k);
  pose.rot('kneeL', 0.3 * k);
  pose.rot('kneeR', 0.35 * k);
  pose.hipsY = -0.06 * k;
  pose.hipsZ = -0.06 * k;
}

/** Common "flat on the back" pose. */
function lyingPose(pose: Pose, a: AnimContext, settle: number): void {
  pose.rootPitch = -HALF_PI * settle;
  pose.rootY = 0.13 * settle;
  pose.rot('shoulderL', -0.25 * settle, 0, 1.15 * settle);
  pose.rot('shoulderR', -0.2 * settle, 0, -1.0 * settle);
  pose.rot('elbowL', -0.5 * settle);
  pose.rot('elbowR', -0.7 * settle);
  pose.rot('hipL', -0.3 * settle, 0, 0.16 * settle);
  pose.rot('hipR', -0.12 * settle, 0, -0.2 * settle);
  pose.rot('kneeL', 0.55 * settle);
  pose.rot('kneeR', 0.22 * settle);
  pose.rot('head', -0.1 * settle, 0.5 * settle, 0);
  pose.rot('footL', 0.3 * settle);
  pose.rot('footR', 0.3 * settle);
  void a;
}

function knockDown(pose: Pose, a: AnimContext): void {
  const u = a.u;
  const fall = ss(0, 0.62, u);
  const fallIn = fall * fall;
  lyingPose(pose, a, fallIn);
  // Flail on the way down, small bounce on landing.
  const flail = Math.sin(clamp01(u / 0.62) * PI);
  pose.add('shoulderL', -1.2 * flail, 0, 0.3 * flail);
  pose.add('shoulderR', -1.2 * flail, 0, -0.3 * flail);
  pose.add('kneeL', 0.6 * flail);
  pose.add('kneeR', 0.7 * flail);
  pose.add('spine', -0.25 * flail);
  const bounce = Math.sin(ss(0.62, 1, u) * PI) * 0.045;
  pose.rootY += bounce;
  pose.hipsY = -0.1 * flail;
}

function lying(pose: Pose, a: AnimContext): void {
  lyingPose(pose, a, 1);
  const b = Math.sin((a.time + a.seed * 4) * 1.4);
  pose.add('chest', -0.02 * b);
  pose.add('head', 0, 0.04 * Math.sin(a.time * 0.9 + a.seed * 6), 0);
}

function getUp(pose: Pose, a: AnimContext): void {
  const u = a.u;
  const sit = ss(0, 0.45, u);
  const stand = ss(0.4, 1, u);
  lyingPose(pose, a, 1 - stand);
  // Curl up into a crouch, then straighten.
  const crouch = sit * (1 - stand);
  pose.rootPitch = mix(-HALF_PI, 0, ss(0.1, 0.8, u));
  pose.rootY = 0.13 * (1 - ss(0.1, 0.7, u));
  pose.add('spine', 0.75 * crouch);
  pose.add('chest', 0.35 * crouch);
  pose.add('hipL', -1.3 * crouch);
  pose.add('hipR', -1.3 * crouch);
  pose.add('kneeL', 1.5 * crouch);
  pose.add('kneeR', 1.6 * crouch);
  pose.add('shoulderL', -0.5 * crouch, 0, -0.7 * crouch);
  pose.add('shoulderR', -0.5 * crouch, 0, 0.7 * crouch);
  pose.hipsY = -0.3 * crouch;
  if (stand > 0.999) restArms(pose, a);
}

/** Face down on the floor with the hands over the head, trembling (colleagues during a raid). */
function cower(pose: Pose, a: AnimContext): void {
  const t = a.time + a.seed * 7;
  const tremble = Math.sin(t * 21) * 0.5 + Math.sin(t * 33.7) * 0.5;
  pose.rootPitch = HALF_PI;
  pose.rootY = 0.14;
  pose.rootRoll = tremble * 0.012;
  pose.rot('spine', 0.05 + tremble * 0.01);
  pose.rot('chest', 0.08);
  pose.rot('neck', 0.2);
  pose.rot('head', 0.25, 0.25 + tremble * 0.02, 0);
  pose.rot('shoulderL', -2.55, 0, 0.55);
  pose.rot('elbowL', -1.95 + tremble * 0.03);
  pose.rot('shoulderR', -2.55, 0, -0.55);
  pose.rot('elbowR', -1.95 - tremble * 0.03);
  pose.rot('hipL', 0.05, 0, 0.14);
  pose.rot('kneeL', 0.25 + tremble * 0.02);
  pose.rot('hipR', -0.3, 0, -0.22);
  pose.rot('kneeR', 0.75);
  pose.rot('footL', 0.9);
  pose.rot('footR', 0.9);
}

function interact(pose: Pose, a: AnimContext): void {
  restArms(pose, a);
  const k = Math.sin(clamp01(a.u) * PI);
  // Reach with the free hand.
  if (a.holding) {
    pose.rot('shoulderL', -1.25 * k + 0.04, 0, 0.09 - 0.2 * k);
    pose.rot('elbowL', -0.18 - 0.45 * k);
    pose.add('chest', 0, -0.2 * k, 0);
  } else {
    pose.rot('shoulderR', -1.25 * k + 0.04, 0, -0.09 + 0.2 * k);
    pose.rot('elbowR', -0.18 - 0.45 * k);
    pose.add('chest', 0, 0.2 * k, 0);
  }
  pose.add('spine', 0.16 * k);
  pose.add('head', 0.12 * k);
  pose.rot('hipL', -0.04);
  pose.rot('hipR', -0.04);
  pose.rot('kneeL', 0.08 + 0.1 * k);
  pose.rot('kneeR', 0.08 + 0.1 * k);
  pose.hipsY = -0.02 * k;
}

/** Dizzy standing sway (staggered enemy). */
function stunned(pose: Pose, a: AnimContext): void {
  // Slumped and swaying: head down, knees bent, arms hanging loose.
  const t = a.time + a.seed * 3;
  const s = Math.sin(t * 3.2);
  const c = Math.cos(t * 3.2);
  pose.rot('hips', 0, 0, 0.09 * s);
  pose.rot('spine', 0.4 + 0.08 * c, 0, 0.2 * s);
  pose.rot('chest', 0.22, 0, 0.1 * s);
  pose.rot('neck', 0.3);
  pose.rot('head', 0.42 + 0.12 * c, 0.24 * s, 0.26 * s);
  pose.rot('shoulderL', 0.35 + 0.14 * c, 0, 0.12);
  pose.rot('shoulderR', 0.35 - 0.14 * c, 0, -0.12);
  pose.rot('elbowL', -0.12);
  pose.rot('elbowR', -0.12);
  pose.rot('hipL', -0.34, 0, 0.12);
  pose.rot('hipR', -0.34, 0, -0.12);
  pose.rot('kneeL', 0.66);
  pose.rot('kneeR', 0.66);
  pose.hipsY = -0.15;
  pose.hipsX = 0.06 * s;
}

function handsUp(pose: Pose, a: AnimContext): void {
  const t = a.time + a.seed * 5;
  const shake = Math.sin(t * 17) * 0.02;
  pose.rot('shoulderL', -2.75, 0, 0.45 + shake);
  pose.rot('elbowL', -0.55);
  pose.rot('shoulderR', -2.75, 0, -0.45 - shake);
  pose.rot('elbowR', -0.55);
  pose.rot('spine', -0.04);
  pose.rot('head', -0.08);
  pose.rot('kneeL', 0.12);
  pose.rot('kneeR', 0.12);
  pose.rot('hipL', -0.06, 0, 0.04);
  pose.rot('hipR', -0.06, 0, -0.04);
  pose.hipsY = -0.015;
  breathing(pose, a, 1.6);
}

/** Defensive stance with the forearms up (brute guard, shield). */
function guard(pose: Pose, a: AnimContext): void {
  pose.rot('spine', 0.14);
  pose.rot('chest', 0.08);
  pose.rot('head', -0.1);
  pose.rot('shoulderL', -1.1, 0, -0.25);
  pose.rot('elbowL', -1.75);
  pose.rot('shoulderR', -1.0, 0, 0.25);
  pose.rot('elbowR', -1.7);
  pose.rot('hipL', -0.35, 0, 0.1);
  pose.rot('kneeL', 0.5);
  pose.rot('hipR', 0.15, 0, -0.1);
  pose.rot('kneeR', 0.35);
  pose.hipsY = -0.08;
  breathing(pose, a, 0.8);
}

/** Friendly wave with the free hand (greeting colleagues in the routine). */
function wave(pose: Pose, a: AnimContext): void {
  idle(pose, a);
  const k = Math.sin(clamp01(a.u) * PI);
  const w = Math.sin(a.time * 11) * 0.35 * k;
  pose.rot('shoulderL', -0.3 * k + 0.04, 0, 0.09 + 2.2 * k);
  pose.rot('elbowL', -0.18 - 1.2 * k, 0, w);
  pose.add('head', 0, 0.12 * k, 0);
}

/** The built-in animation set. More can be added with CharacterFactory.registerAnimation(). */
export const BUILT_IN_ANIMATIONS: readonly CharacterAnimation[] = [
  { id: 'idle', loop: true, duration: 4, fade: 0.18, evaluate: idle },
  { id: 'walk', loop: true, duration: 1, fade: 0.16, evaluate: walk },
  { id: 'run', loop: true, duration: 0.6, fade: 0.12, evaluate: run },
  { id: 'sprint', loop: true, duration: 0.5, fade: 0.12, evaluate: sprint },
  { id: 'dash', loop: false, duration: 0.22, fade: 0.05, evaluate: dash },
  { id: 'attackLight1', loop: false, duration: 0.36, fade: 0.05, next: 'idle', evaluate: attackLight1 },
  { id: 'attackLight2', loop: false, duration: 0.36, fade: 0.05, next: 'idle', evaluate: attackLight2 },
  { id: 'attackLight3', loop: false, duration: 0.48, fade: 0.05, next: 'idle', evaluate: attackLight3 },
  { id: 'attackHeavy', loop: false, duration: 0.9, fade: 0.08, next: 'idle', evaluate: attackHeavy },
  { id: 'hit', loop: false, duration: 0.38, fade: 0.04, next: 'idle', evaluate: hit },
  { id: 'knockDown', loop: false, duration: 0.7, fade: 0.06, next: 'lying', evaluate: knockDown },
  { id: 'lying', loop: true, duration: 4, fade: 0.2, evaluate: lying },
  { id: 'getUp', loop: false, duration: 0.9, fade: 0.1, next: 'idle', evaluate: getUp },
  { id: 'cower', loop: true, duration: 4, fade: 0.35, evaluate: cower },
  { id: 'interact', loop: false, duration: 0.5, fade: 0.08, next: 'idle', evaluate: interact },
  { id: 'stunned', loop: true, duration: 2, fade: 0.15, evaluate: stunned },
  { id: 'handsUp', loop: true, duration: 4, fade: 0.25, evaluate: handsUp },
  { id: 'guard', loop: true, duration: 4, fade: 0.15, evaluate: guard },
  { id: 'wave', loop: false, duration: 1.4, fade: 0.15, next: 'idle', evaluate: wave },
];

/** Ids of the built-in animations (custom ones are plain strings). */
export type BuiltInAnimationId =
  | 'idle'
  | 'walk'
  | 'run'
  | 'sprint'
  | 'dash'
  | 'attackLight1'
  | 'attackLight2'
  | 'attackLight3'
  | 'attackHeavy'
  | 'hit'
  | 'knockDown'
  | 'lying'
  | 'getUp'
  | 'cower'
  | 'interact'
  | 'stunned'
  | 'handsUp'
  | 'guard'
  | 'wave';
export type AnimationId = BuiltInAnimationId | (string & {});
