import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BUILT_IN_ANIMATIONS,
  JOINTS,
  Pose,
  type AnimContext,
  type AnimationId,
  type CharacterAnimation,
  type JointName,
} from './CharacterAnimations';
import { PALETTE } from './materials';

export { JOINTS, ATTACK_ANIM_WINDOWS } from './CharacterAnimations';
export type { JointName, AnimationId, CharacterAnimation, AnimContext } from './CharacterAnimations';
export { Pose } from './CharacterAnimations';

/**
 * Procedural low-poly humanoid: built from primitives and merged into ONE skinned mesh per
 * character (every part bound rigidly to its joint, vertex colours, one material), named joints,
 * accessories and held props, procedural animation with cross-fading. No external assets.
 *
 * The rig is authored facing +Z with the feet at the origin of `rig.root`; gameplay moves
 * `rig.root.position` and sets `rig.root.rotation.y` to the facing yaw.
 */
export type HeldProp = 'briefcase' | 'bat' | 'taser' | 'tray' | 'tablet';
export type HairStyle = 'short' | 'side' | 'bun' | 'long' | 'bald';
export type Build = 'slim' | 'average' | 'heavy';
export type Accessory = 'visor' | 'mask' | 'badge' | 'tie' | 'held' | 'cap';

export interface CharacterAppearance {
  /** Body height in metres. Default 1.8. */
  height?: number;
  build?: Build;
  skin?: number;
  hair?: { color: number; style: HairStyle };
  /**
   * 'shirt': shirt + trousers (bank staff). 'coveralls': one-piece work suit (the Auditors).
   * 'suit': jacket + trousers (managers, customers).
   */
  outfit: 'shirt' | 'coveralls' | 'suit';
  /** Shirt / jacket / coverall colour. */
  top?: number;
  /** Trousers colour (ignored for coveralls). */
  bottom?: number;
  shoes?: number;
  /** Rolled sleeves show the forearms (the hero). Default false. */
  rolledSleeves?: boolean;
  /** Tie colour; omit for none. */
  tie?: number;
  /** Name badge on the chest. */
  badge?: boolean;
  /** Wrap-around AR visor with a glowing lens. `true` = built and visible; toggle with setAccessory. */
  visor?: boolean;
  /** Emissive lens colour. Default arCyan. */
  visorColor?: number;
  /** Cartoon mask with the bar-chart motif (the Auditors). */
  mask?: boolean;
  /** Colours of the chart bars on the mask, left to right. */
  maskBars?: number[];
  /** Hood/balaclava colour covering the hair. */
  hood?: number;
  /** Peaked cap colour (security guard). */
  cap?: number;
  /** Prop in the right hand. */
  held?: HeldProp;
  /** Second colour for trims: coverall zipper, belt, boots. */
  accent?: number;
  /**
   * Signal colour: an armband on each upper arm and a stripe over the hood. One saturated
   * band on a dark suit is what separates an Auditor from the pale lobby; enemy types may
   * use their own colour to be told apart at a glance.
   */
  band?: number;
}

/** Alex, the hero: light-blue shirt with rolled sleeves, navy tie, charcoal trousers, badge. */
export const HERO_APPEARANCE: CharacterAppearance = {
  height: 1.8,
  build: 'average',
  skin: PALETTE.skinLight,
  hair: { color: PALETTE.hairBrown, style: 'side' },
  outfit: 'shirt',
  top: PALETTE.shirtBlue,
  bottom: PALETTE.trousersCharcoal,
  shoes: PALETTE.shoeBlack,
  rolledSleeves: true,
  tie: PALETTE.tieNavy,
  badge: true,
  visor: true,
  held: 'briefcase',
};

/** Base look of an Auditor; enemy types spread and tweak it. */
export const AUDITOR_APPEARANCE: CharacterAppearance = {
  height: 1.82,
  build: 'average',
  outfit: 'coveralls',
  top: PALETTE.coverallGrey,
  accent: PALETTE.coverallDark,
  shoes: PALETTE.shoeBlack,
  hood: PALETTE.coverallDark,
  band: PALETTE.auditorBand,
  mask: true,
  maskBars: [PALETTE.arTeal, PALETTE.arWarn, PALETTE.arDanger, PALETTE.meridianGold],
};

/** A bank colleague; give each one a different hair and shirt. */
export const COLLEAGUE_APPEARANCE: CharacterAppearance = {
  height: 1.74,
  build: 'slim',
  skin: PALETTE.skinTan,
  hair: { color: PALETTE.hairDark, style: 'bun' },
  outfit: 'shirt',
  top: 0xf2efe8,
  bottom: PALETTE.tieNavy,
  shoes: PALETTE.shoeBlack,
  badge: true,
};

// ---- geometry building -----------------------------------------------------------------------

const tmpColor = new THREE.Color();
const tmpMatrix = new THREE.Matrix4();
const tmpQuat = new THREE.Quaternion();
const tmpEuler = new THREE.Euler();
const tmpPos = new THREE.Vector3();
const tmpScale = new THREE.Vector3();

interface Xform {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

/** Collects coloured primitives and merges them into one geometry. */
class PartBucket {
  private readonly geos: THREE.BufferGeometry[] = [];

  add(geometry: THREE.BufferGeometry, color: number, t: Xform = {}): this {
    tmpEuler.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpPos.set(t.x ?? 0, t.y ?? 0, t.z ?? 0);
    tmpScale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
    tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
    geometry.applyMatrix4(tmpMatrix);
    tmpColor.set(color);
    const count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.geos.push(geometry);
    return this;
  }

  get empty(): boolean {
    return this.geos.length === 0;
  }

  build(): THREE.BufferGeometry | null {
    if (this.geos.length === 0) return null;
    const merged = BufferGeometryUtils.mergeGeometries(this.geos, false);
    for (const g of this.geos) g.dispose();
    this.geos.length = 0;
    if (merged) {
      merged.deleteAttribute('uv');
      merged.computeBoundingSphere();
    }
    return merged;
  }
}

/** A limb segment hanging from y = 0 down to y = -length, with rounded ends. */
function limb(bucket: PartBucket, color: number, rTop: number, rBottom: number, length: number, seg = 8): void {
  bucket.add(new THREE.CylinderGeometry(rTop, rBottom, length, seg, 1, true), color, { y: -length / 2 });
  bucket.add(new THREE.SphereGeometry(rTop, seg, 6), color);
  bucket.add(new THREE.SphereGeometry(rBottom, seg, 6), color, { y: -length });
}

interface BodyMetrics {
  hipsY: number;
  spineY: number;
  chestY: number;
  neckY: number;
  headY: number;
  shoulderX: number;
  shoulderY: number;
  upperArm: number;
  foreArm: number;
  hipX: number;
  hipY: number;
  thigh: number;
  shin: number;
  /** Width multiplier from the build. */
  wide: number;
  /** Limb thickness multiplier. */
  thick: number;
}

function metricsFor(build: Build): BodyMetrics {
  const wide = build === 'heavy' ? 1.24 : build === 'slim' ? 0.92 : 1;
  const thick = build === 'heavy' ? 1.3 : build === 'slim' ? 0.9 : 1;
  return {
    hipsY: 0.97,
    spineY: 0.07,
    chestY: 0.17,
    neckY: 0.315,
    headY: 0.075,
    shoulderX: 0.205 * wide,
    shoulderY: 0.25,
    upperArm: 0.28,
    foreArm: 0.255,
    hipX: 0.095 * (0.6 + 0.4 * wide),
    hipY: -0.05,
    thigh: 0.42,
    shin: 0.41,
    wide,
    thick,
  };
}

type JointBuckets = Record<JointName, PartBucket>;

interface BuiltCharacter {
  /** One merged geometry per joint (null when the joint has no visible part). */
  body: Record<JointName, THREE.BufferGeometry | null>;
  /**
   * The whole body as one geometry in the rig's rest space, every vertex bound to its joint
   * (rigid skinning). Built by the first rig of this appearance; one draw call per character.
   */
  skinned: THREE.BufferGeometry | null;
  visorLens: THREE.BufferGeometry | null;
  visorFrame: THREE.BufferGeometry | null;
  mask: THREE.BufferGeometry | null;
  badge: THREE.BufferGeometry | null;
  tie: THREE.BufferGeometry | null;
  cap: THREE.BufferGeometry | null;
  metrics: BodyMetrics;
}

function buildCharacterGeometry(a: CharacterAppearance): BuiltCharacter {
  const m = metricsFor(a.build ?? 'average');
  const skin = a.skin ?? PALETTE.skinLight;
  const top = a.top ?? PALETTE.shirtBlue;
  const coveralls = a.outfit === 'coveralls';
  const suit = a.outfit === 'suit';
  const bottom = coveralls ? top : (a.bottom ?? PALETTE.trousersCharcoal);
  const shoes = a.shoes ?? PALETTE.shoeBlack;
  const accent = a.accent ?? (coveralls ? PALETTE.coverallDark : PALETTE.shoeBlack);
  const gloves = coveralls ? accent : skin;
  const sleeve = top;
  const forearmColor = a.rolledSleeves ? skin : sleeve;
  const headColor = a.hood ?? skin;
  const shirtUnder = suit ? 0xf2efe8 : top;
  const w = m.wide;
  const k = m.thick;

  const b = {} as JointBuckets;
  for (const j of JOINTS) b[j] = new PartBucket();

  // Pelvis and belt.
  b.hips.add(new THREE.SphereGeometry(0.128, 10, 8), bottom, { y: -0.03, sx: 1.12 * w, sy: 0.82, sz: 0.82 });
  b.hips.add(new THREE.CylinderGeometry(0.128, 0.13, 0.045, 12), coveralls ? accent : 0x1a1512, {
    y: 0.055,
    sx: w,
    sz: 0.74,
  });
  if (!coveralls) {
    b.hips.add(new THREE.BoxGeometry(0.04, 0.035, 0.012), PALETTE.brass, { y: 0.055, z: 0.097 });
  } else {
    // Tool pouch on the belt.
    b.hips.add(new THREE.BoxGeometry(0.075, 0.085, 0.045), accent, { x: -0.115 * w, y: 0.01, z: 0.06 });
  }

  // Abdomen.
  b.spine.add(new THREE.CylinderGeometry(0.124, 0.127, 0.21, 12), top, { y: 0.085, sx: w, sz: 0.72 });

  // Rib cage: a lathe profile gives sloped shoulders and a waist.
  const profile = [
    new THREE.Vector2(0.118, -0.05),
    new THREE.Vector2(0.13, 0.02),
    new THREE.Vector2(0.158, 0.11),
    new THREE.Vector2(0.176, 0.19),
    new THREE.Vector2(0.172, 0.245),
    new THREE.Vector2(0.135, 0.285),
    new THREE.Vector2(0.07, 0.31),
    new THREE.Vector2(0.0, 0.318),
  ];
  b.chest.add(new THREE.LatheGeometry(profile, 14), top, { sx: 1.08 * w, sz: 0.68 });
  // Shoulder caps.
  b.chest.add(new THREE.SphereGeometry(0.06 * k, 10, 8), sleeve, { x: m.shoulderX - 0.006, y: m.shoulderY - 0.012, sy: 0.92 });
  b.chest.add(new THREE.SphereGeometry(0.06 * k, 10, 8), sleeve, { x: -m.shoulderX + 0.006, y: m.shoulderY - 0.012, sy: 0.92 });
  // Collar.
  b.chest.add(new THREE.CylinderGeometry(0.058, 0.082, 0.05, 10, 1, true), suit ? shirtUnder : top, { y: 0.318 });
  if (coveralls) {
    // Zipper and a chest pocket.
    b.chest.add(new THREE.BoxGeometry(0.014, 0.33, 0.01), accent, { y: 0.12, z: 0.118, rx: 0.1 });
    b.chest.add(new THREE.BoxGeometry(0.07, 0.06, 0.01), accent, { x: 0.085 * w, y: 0.17, z: 0.107 });
    b.spine.add(new THREE.BoxGeometry(0.014, 0.2, 0.01), accent, { y: 0.085, z: 0.093 });
  } else if (suit) {
    // Shirt front between the lapels.
    b.chest.add(new THREE.BoxGeometry(0.075, 0.2, 0.01), shirtUnder, { y: 0.205, z: 0.112, rx: 0.12 });
  } else {
    // Button placket.
    b.chest.add(new THREE.BoxGeometry(0.022, 0.3, 0.006), tintColor(top, -0.06), { y: 0.13, z: 0.117, rx: 0.1 });
  }

  // Neck and head.
  b.neck.add(new THREE.CylinderGeometry(0.043, 0.048, 0.1, 8), a.hood !== undefined ? a.hood : skin, { y: 0.035 });
  b.head.add(new THREE.SphereGeometry(0.112, 14, 12), headColor, { y: 0.105, sx: 0.94, sy: 1.1, sz: 1.0 });
  if (a.hood === undefined) {
    // Ears and a hint of a nose give the head a readable front without drawing a face.
    b.head.add(new THREE.SphereGeometry(0.022, 6, 5), skin, { x: 0.104, y: 0.1, sz: 0.6 });
    b.head.add(new THREE.SphereGeometry(0.022, 6, 5), skin, { x: -0.104, y: 0.1, sz: 0.6 });
    b.head.add(new THREE.SphereGeometry(0.018, 6, 5), tintColor(skin, -0.04), { y: 0.092, z: 0.112, sy: 1.25 });
    const hair = a.hair;
    if (hair && hair.style !== 'bald') {
      // Cap of hair tilted back so the forehead stays clear.
      b.head.add(new THREE.SphereGeometry(0.119, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52), hair.color, {
        y: 0.112,
        rx: -0.42,
        sx: 0.96,
        sy: 1.08,
        sz: 1.03,
      });
      if (hair.style === 'side') {
        // Swept fringe.
        b.head.add(new THREE.SphereGeometry(0.06, 8, 6), hair.color, { x: 0.035, y: 0.2, z: 0.07, sx: 1.5, sy: 0.55, sz: 1.0, rz: -0.2 });
      } else if (hair.style === 'bun') {
        b.head.add(new THREE.SphereGeometry(0.05, 8, 6), hair.color, { y: 0.19, z: -0.11 });
      } else if (hair.style === 'long') {
        b.head.add(new THREE.CylinderGeometry(0.105, 0.12, 0.2, 10, 1, true, Math.PI * 0.5, Math.PI), hair.color, {
          y: 0.03,
          sz: 0.9,
        });
      }
    }
  } else {
    // Hood seam around the face opening.
    b.head.add(new THREE.TorusGeometry(0.094, 0.012, 5, 14), tintColor(a.hood, -0.08), { y: 0.105, z: 0.045, sy: 1.12 });
    if (a.band !== undefined) {
      // Stripe over the crown, visible from the high combat camera.
      b.head.add(new THREE.TorusGeometry(0.113, 0.011, 5, 14, Math.PI), a.band, { y: 0.112, ry: Math.PI / 2, sx: 1.0, sy: 1.12 });
    }
  }

  // Arms.
  for (const side of ['L', 'R'] as const) {
    const sh = b[`shoulder${side}`];
    const el = b[`elbow${side}`];
    const ha = b[`hand${side}`];
    limb(sh, sleeve, 0.054 * k, 0.046 * k, m.upperArm);
    if (a.band !== undefined) {
      sh.add(new THREE.CylinderGeometry(0.059 * k, 0.057 * k, 0.07, 10), a.band, { y: -m.upperArm * 0.42 });
    }
    if (a.rolledSleeves) {
      // Rolled cuff just above the elbow.
      sh.add(new THREE.CylinderGeometry(0.056 * k, 0.056 * k, 0.045, 8), tintColor(sleeve, -0.07), { y: -m.upperArm + 0.045 });
    }
    limb(el, forearmColor, 0.043 * k, 0.034 * k, m.foreArm);
    if (!a.rolledSleeves && !coveralls) {
      el.add(new THREE.CylinderGeometry(0.037 * k, 0.037 * k, 0.03, 8), suit ? shirtUnder : tintColor(sleeve, -0.07), {
        y: -m.foreArm + 0.02,
      });
    }
    ha.add(new THREE.SphereGeometry(0.043 * k, 8, 6), gloves, { y: -0.05, sx: 0.8, sy: 1.25, sz: 1.0 });
  }

  // Legs.
  for (const side of ['L', 'R'] as const) {
    const hip = b[`hip${side}`];
    const knee = b[`knee${side}`];
    const foot = b[`foot${side}`];
    limb(hip, bottom, 0.083 * k, 0.062 * k, m.thigh);
    limb(knee, bottom, 0.06 * k, 0.046 * k, m.shin);
    if (coveralls) {
      // Boot shaft.
      knee.add(new THREE.CylinderGeometry(0.056 * k, 0.052 * k, 0.16, 8), accent, { y: -m.shin + 0.08 });
    }
    // Shoe: a capsule lying along Z, flattened, with the sole on the ground.
    foot.add(new THREE.CapsuleGeometry(0.05 * k, 0.13, 4, 8), coveralls ? accent : shoes, {
      rx: Math.PI / 2,
      y: -0.05,
      z: 0.055,
      sy: 0.8,
    });
    foot.add(new THREE.BoxGeometry(0.094 * k, 0.018, 0.225), 0x0e0e0f, { y: -0.081, z: 0.055 });
  }

  // Accessories (separate meshes so they can be toggled).
  let tie: THREE.BufferGeometry | null = null;
  if (a.tie !== undefined) {
    const t = new PartBucket();
    t.add(new THREE.BoxGeometry(0.05, 0.045, 0.02), a.tie, { y: 0.292, z: 0.092 });
    t.add(new THREE.BoxGeometry(0.058, 0.27, 0.012), a.tie, { y: 0.14, z: 0.123, rx: 0.1 });
    t.add(new THREE.BoxGeometry(0.041, 0.041, 0.012), a.tie, { y: 0.004, z: 0.109, rz: Math.PI / 4, rx: 0.1 });
    tie = t.build();
  }
  let badge: THREE.BufferGeometry | null = null;
  if (a.badge) {
    const t = new PartBucket();
    t.add(new THREE.BoxGeometry(0.062, 0.044, 0.008), 0xf6f4ee, { x: 0.092 * w, y: 0.165, z: 0.108, ry: 0.35 });
    t.add(new THREE.BoxGeometry(0.062, 0.013, 0.009), PALETTE.meridianGreen, { x: 0.092 * w, y: 0.181, z: 0.1085, ry: 0.35 });
    t.add(new THREE.BoxGeometry(0.012, 0.016, 0.009), PALETTE.brass, { x: 0.092 * w, y: 0.193, z: 0.107, ry: 0.35 });
    badge = t.build();
  }
  let cap: THREE.BufferGeometry | null = null;
  if (a.cap !== undefined) {
    const t = new PartBucket();
    t.add(new THREE.CylinderGeometry(0.112, 0.116, 0.07, 12), a.cap, { y: 0.2 });
    t.add(new THREE.CylinderGeometry(0.1, 0.1, 0.012, 12, 1, false, -Math.PI / 2.2, Math.PI / 1.1), tintColor(a.cap, -0.1), {
      y: 0.17,
      z: 0.07,
    });
    cap = t.build();
  }
  let mask: THREE.BufferGeometry | null = null;
  if (a.mask) {
    const t = new PartBucket();
    // Face plate hugging the front of the head.
    t.add(
      new THREE.SphereGeometry(0.121, 12, 8, Math.PI / 2 - 0.95, 1.9, Math.PI * 0.2, Math.PI * 0.62),
      PALETTE.maskWhite,
      { y: 0.105, sx: 0.95, sy: 1.1, sz: 1.02 },
    );
    // Two square "eyes" and a rising bar chart for a grin: the Auditors' motif.
    t.add(new THREE.BoxGeometry(0.034, 0.022, 0.012), 0x1b1d21, { x: 0.04, y: 0.142, z: 0.111 });
    t.add(new THREE.BoxGeometry(0.034, 0.022, 0.012), 0x1b1d21, { x: -0.04, y: 0.142, z: 0.111 });
    const bars = a.maskBars ?? [PALETTE.arTeal, PALETTE.arWarn, PALETTE.arDanger, PALETTE.meridianGold];
    const heights = [0.022, 0.036, 0.03, 0.05];
    bars.slice(0, 4).forEach((color, i) => {
      const h = heights[i] as number;
      const x = -0.045 + i * 0.03;
      t.add(new THREE.BoxGeometry(0.02, h, 0.012), color, { x: -x, y: 0.05 + h / 2, z: 0.117 - Math.abs(x) * 0.25 });
    });
    mask = t.build();
  }
  let visorLens: THREE.BufferGeometry | null = null;
  let visorFrame: THREE.BufferGeometry | null = null;
  if (a.visor) {
    const arc = Math.PI * 1.12;
    visorLens = new THREE.CylinderGeometry(0.119, 0.117, 0.05, 18, 1, true, -arc / 2, arc);
    visorLens.scale(0.97, 1, 1.03);
    visorLens.translate(0, 0.13, 0);
    const f = new PartBucket();
    f.add(new THREE.CylinderGeometry(0.1215, 0.1215, 0.012, 18, 1, true, -arc / 2 - 0.25, arc + 0.5), 0x20242a, {
      y: 0.16,
      sx: 0.97,
      sz: 1.03,
    });
    f.add(new THREE.CylinderGeometry(0.1205, 0.1195, 0.01, 18, 1, true, -arc / 2 - 0.25, arc + 0.5), 0x20242a, {
      y: 0.101,
      sx: 0.97,
      sz: 1.03,
    });
    // Little emitter block on the right temple.
    f.add(new THREE.BoxGeometry(0.02, 0.035, 0.05), 0x2b3038, { x: -0.115, y: 0.13, z: 0.02 });
    visorFrame = f.build();
  }

  const body = {} as Record<JointName, THREE.BufferGeometry | null>;
  for (const j of JOINTS) body[j] = b[j].build();
  return { body, skinned: null, visorLens, visorFrame, mask, badge, tie, cap, metrics: m };
}

function tintColor(color: number, lightness: number): number {
  const c = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl, THREE.SRGBColorSpace);
  c.setHSL(hsl.h, hsl.s, Math.min(1, Math.max(0, hsl.l + lightness)), THREE.SRGBColorSpace);
  return c.getHex(THREE.SRGBColorSpace);
}

function buildHeldProp(kind: HeldProp): THREE.BufferGeometry | null {
  const t = new PartBucket();
  switch (kind) {
    case 'briefcase': {
      // Hangs below the hand: long along Z, thin along X.
      const leather = 0x4a2f1c;
      t.add(new THREE.BoxGeometry(0.1, 0.29, 0.42), leather, { y: -0.27 });
      t.add(new THREE.BoxGeometry(0.104, 0.03, 0.424), tintColor(leather, -0.06), { y: -0.2 });
      t.add(new THREE.TorusGeometry(0.05, 0.011, 5, 10, Math.PI), 0x22160e, { y: -0.115, ry: Math.PI / 2 });
      t.add(new THREE.BoxGeometry(0.106, 0.035, 0.03), PALETTE.brass, { y: -0.2, z: 0.12 });
      t.add(new THREE.BoxGeometry(0.106, 0.035, 0.03), PALETTE.brass, { y: -0.2, z: -0.12 });
      for (const sz of [-1, 1]) {
        for (const sy of [-1, 1]) {
          t.add(new THREE.BoxGeometry(0.108, 0.035, 0.035), PALETTE.brass, { y: -0.27 + sy * 0.13, z: sz * 0.195 });
        }
      }
      break;
    }
    case 'bat': {
      const wood = 0xb98c5a;
      t.add(new THREE.CylinderGeometry(0.036, 0.02, 0.78, 8), wood, { y: -0.05, z: 0.3, rx: Math.PI / 2 - 0.35 });
      t.add(new THREE.SphereGeometry(0.036, 8, 6), wood, { y: 0.085, z: 0.665 });
      t.add(new THREE.CylinderGeometry(0.024, 0.024, 0.2, 8), 0x23262b, { y: -0.155, z: 0.012, rx: Math.PI / 2 - 0.35 });
      break;
    }
    case 'taser': {
      t.add(new THREE.BoxGeometry(0.04, 0.05, 0.16), 0x2b3038, { y: -0.06, z: 0.06 });
      t.add(new THREE.BoxGeometry(0.036, 0.09, 0.04), 0x1b1d21, { y: -0.1, z: 0.0 });
      t.add(new THREE.BoxGeometry(0.03, 0.03, 0.02), PALETTE.arWarn, { y: -0.06, z: 0.15 });
      break;
    }
    case 'tray': {
      t.add(new THREE.CylinderGeometry(0.2, 0.19, 0.018, 16), PALETTE.steel, { y: -0.03, z: 0.12 });
      t.add(new THREE.CylinderGeometry(0.04, 0.032, 0.09, 10), PALETTE.ceramicWhite, { x: 0.07, y: 0.025, z: 0.15 });
      t.add(new THREE.CylinderGeometry(0.04, 0.032, 0.09, 10), PALETTE.ceramicWhite, { x: -0.07, y: 0.025, z: 0.1 });
      break;
    }
    case 'tablet': {
      t.add(new THREE.BoxGeometry(0.02, 0.26, 0.19), 0x1b1d21, { y: -0.1, z: 0.05 });
      t.add(new THREE.BoxGeometry(0.004, 0.23, 0.16), PALETTE.screenBlue, { x: 0.012, y: -0.1, z: 0.05 });
      break;
    }
  }
  return t.build();
}

// ---- factory ---------------------------------------------------------------------------------

export interface PlayOptions {
  /** Cross-fade time in seconds (default: the animation's own). */
  fade?: number;
  /** Length override in seconds, so gameplay timing drives the animation. */
  duration?: number;
  /** Restart even if this animation is already playing. Default false for loops, true for one-shots. */
  restart?: boolean;
}

export interface CharacterRigOptions {
  /** Soft dark disc under the feet (used when shadow maps are off). Default true. */
  blobShadow?: boolean;
  castShadow?: boolean;
}

/**
 * Creates rigs and owns what they share: the animation table, cached geometry per appearance and
 * the blob-shadow resources. One instance lives in the GameContext (`ctx.characters`).
 */
export class CharacterFactory {
  private readonly animations = new Map<string, CharacterAnimation>();
  private readonly geometryCache = new Map<string, BuiltCharacter>();
  private readonly propCache = new Map<HeldProp, THREE.BufferGeometry | null>();
  private blobGeometry: THREE.BufferGeometry | null = null;
  private blobMaterial: THREE.MeshBasicMaterial | null = null;
  private blobTexture: THREE.Texture | null = null;
  private seedCounter = 0;

  constructor() {
    for (const anim of BUILT_IN_ANIMATIONS) this.animations.set(anim.id, anim);
  }

  /** Adds (or replaces) an animation that every rig can then play by id. */
  registerAnimation(animation: CharacterAnimation): void {
    this.animations.set(animation.id, animation);
  }

  getAnimation(id: string): CharacterAnimation | undefined {
    return this.animations.get(id);
  }

  hasAnimation(id: string): boolean {
    return this.animations.has(id);
  }

  animationIds(): string[] {
    return [...this.animations.keys()];
  }

  /** Builds a character. Geometry is shared between rigs with an identical appearance. */
  create(appearance: CharacterAppearance, options: CharacterRigOptions = {}): CharacterRig {
    const key = JSON.stringify(appearance);
    let built = this.geometryCache.get(key);
    if (!built) {
      built = buildCharacterGeometry(appearance);
      this.geometryCache.set(key, built);
    }
    this.seedCounter = (this.seedCounter + 0.6180339887) % 1;
    return new CharacterRig(this, appearance, built, options, this.seedCounter);
  }

  /** @internal */
  heldPropGeometry(kind: HeldProp): THREE.BufferGeometry | null {
    if (!this.propCache.has(kind)) this.propCache.set(kind, buildHeldProp(kind));
    return this.propCache.get(kind) ?? null;
  }

  /** @internal */
  blobShadowMesh(): THREE.Mesh {
    if (!this.blobGeometry) {
      this.blobGeometry = new THREE.CircleGeometry(0.52, 20);
      this.blobGeometry.rotateX(-Math.PI / 2);
    }
    if (!this.blobMaterial) {
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const c2d = canvas.getContext('2d');
        if (c2d) {
          const g = c2d.createRadialGradient(32, 32, 0, 32, 32, 32);
          g.addColorStop(0, 'rgba(0,0,0,0.55)');
          g.addColorStop(0.55, 'rgba(0,0,0,0.3)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          c2d.fillStyle = g;
          c2d.fillRect(0, 0, 64, 64);
          this.blobTexture = new THREE.CanvasTexture(canvas);
        }
      }
      this.blobMaterial = new THREE.MeshBasicMaterial({
        color: 0x000000,
        map: this.blobTexture,
        transparent: true,
        opacity: this.blobTexture ? 1 : 0.25,
        depthWrite: false,
        fog: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
    }
    const mesh = new THREE.Mesh(this.blobGeometry, this.blobMaterial);
    // Above rugs and floor decals (they lie at up to 0.02 m); the offset keeps it from z-fighting with them.
    mesh.position.y = BLOB_HEIGHT;
    mesh.renderOrder = 1;
    mesh.name = 'blob-shadow';
    return mesh;
  }

  /** Frees every cached geometry. Call only when no rig is alive any more. */
  dispose(): void {
    for (const built of this.geometryCache.values()) {
      for (const j of JOINTS) built.body[j]?.dispose();
      built.skinned?.dispose();
      built.visorLens?.dispose();
      built.visorFrame?.dispose();
      built.mask?.dispose();
      built.badge?.dispose();
      built.tie?.dispose();
      built.cap?.dispose();
    }
    this.geometryCache.clear();
    for (const g of this.propCache.values()) g?.dispose();
    this.propCache.clear();
    this.blobGeometry?.dispose();
    this.blobMaterial?.dispose();
    this.blobTexture?.dispose();
    this.blobGeometry = null;
    this.blobMaterial = null;
    this.blobTexture = null;
  }
}

const FLASH_BLACK = new THREE.Color(0x000000);
/** Height of the blob shadow above the floor, metres. */
const BLOB_HEIGHT = 0.035;

/**
 * Merges the per-joint body parts into one geometry in rest space and binds every vertex rigidly
 * to its joint (skinIndex / skinWeight), so a character is one draw call instead of one per joint.
 * `rest[i]` is the rest matrix of JOINTS[i] relative to the rig's pivot.
 */
function buildSkinnedBody(body: Record<JointName, THREE.BufferGeometry | null>, rest: readonly THREE.Matrix4[]): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  JOINTS.forEach((name, index) => {
    const source = body[name];
    if (!source) return;
    const part = source.index ? source.toNonIndexed() : source.clone();
    if (!part.getAttribute('normal')) part.computeVertexNormals();
    part.applyMatrix4(rest[index] as THREE.Matrix4);
    const count = part.getAttribute('position').count;
    if (!part.getAttribute('color')) part.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3));
    const skinIndex = new Uint16Array(count * 4);
    const skinWeight = new Float32Array(count * 4);
    for (let v = 0; v < count; v++) {
      skinIndex[v * 4] = index;
      skinWeight[v * 4] = 1;
    }
    part.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    part.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
    // Only what every part has may be merged.
    for (const key of Object.keys(part.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'color' && key !== 'skinIndex' && key !== 'skinWeight') part.deleteAttribute(key);
    }
    parts.push(part);
  });
  const merged = BufferGeometryUtils.mergeGeometries(parts, false) ?? new THREE.BufferGeometry();
  for (const part of parts) part.dispose();
  // Wide enough for every pose (a lunge, a body lying on the floor), so culling never eats a character.
  merged.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2.4);
  return merged;
}

export class CharacterRig {
  /** Place this at the character's feet; rotation.y is the facing yaw. */
  readonly root = new THREE.Group();
  /** Named joints for attaching things and reading positions. */
  readonly joints: Record<JointName, THREE.Object3D>;
  readonly appearance: Readonly<CharacterAppearance>;
  /** Scale applied for the appearance height (1 = 1.8 m). */
  readonly scale: number;

  private readonly pivot = new THREE.Group();
  private readonly hipsRest: number;
  private readonly material: THREE.MeshStandardMaterial;
  /** The whole body: one skinned mesh, every part bound rigidly to its joint. */
  private readonly body: THREE.SkinnedMesh;
  private readonly skeleton: THREE.Skeleton;
  private readonly lensMaterial: THREE.MeshStandardMaterial | null = null;
  private readonly accessories: Partial<Record<Accessory, THREE.Object3D>> = {};
  private readonly heldAnchor = new THREE.Group();
  private heldKind: HeldProp | null = null;
  private heldMesh: THREE.Mesh | null = null;
  private blob: THREE.Mesh | null = null;
  private readonly castShadow: boolean;

  private readonly poseFrom = new Pose();
  private readonly poseTarget = new Pose();
  private readonly poseOut = new Pose();
  private anim: CharacterAnimation;
  private animTime = 0;
  private animDuration: number;
  private fadeTime = 0;
  private fadeDuration = 0;
  private phase = 0;
  private speed = 0;
  private leanRoll = 0;
  private leanPitch = 0;
  private flashLeft = 0;
  private flashDuration = 0;
  private readonly flashColor = new THREE.Color();
  private readonly ctx: AnimContext;
  private disposed = false;

  /** @internal Use CharacterFactory.create(). */
  constructor(
    private readonly factory: CharacterFactory,
    appearance: CharacterAppearance,
    built: BuiltCharacter,
    options: CharacterRigOptions,
    seed: number,
  ) {
    this.appearance = appearance;
    this.castShadow = options.castShadow ?? true;
    const m = built.metrics;
    this.scale = (appearance.height ?? 1.8) / 1.8;
    this.root.name = 'character';
    this.pivot.name = 'pivot';
    this.pivot.scale.setScalar(this.scale);
    this.root.add(this.pivot);

    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.02 });

    const joints = {} as Record<JointName, THREE.Object3D>;
    for (const name of JOINTS) {
      const o = new THREE.Bone();
      o.name = name;
      joints[name] = o;
    }
    this.joints = joints;
    this.hipsRest = m.hipsY;
    joints.hips.position.set(0, m.hipsY, 0);
    joints.spine.position.set(0, m.spineY, 0);
    joints.chest.position.set(0, m.chestY, 0);
    joints.neck.position.set(0, m.neckY, 0);
    joints.head.position.set(0, m.headY, 0);
    joints.shoulderL.position.set(m.shoulderX, m.shoulderY, 0);
    joints.shoulderR.position.set(-m.shoulderX, m.shoulderY, 0);
    joints.elbowL.position.set(0, -m.upperArm, 0);
    joints.elbowR.position.set(0, -m.upperArm, 0);
    joints.handL.position.set(0, -m.foreArm, 0);
    joints.handR.position.set(0, -m.foreArm, 0);
    joints.hipL.position.set(m.hipX, m.hipY, 0);
    joints.hipR.position.set(-m.hipX, m.hipY, 0);
    joints.kneeL.position.set(0, -m.thigh, 0);
    joints.kneeR.position.set(0, -m.thigh, 0);
    joints.footL.position.set(0, -m.shin, 0);
    joints.footR.position.set(0, -m.shin, 0);

    this.pivot.add(joints.hips);
    joints.hips.add(joints.spine, joints.hipL, joints.hipR);
    joints.spine.add(joints.chest);
    joints.chest.add(joints.neck, joints.shoulderL, joints.shoulderR);
    joints.neck.add(joints.head);
    joints.shoulderL.add(joints.elbowL);
    joints.elbowL.add(joints.handL);
    joints.shoulderR.add(joints.elbowR);
    joints.elbowR.add(joints.handR);
    joints.hipL.add(joints.kneeL);
    joints.kneeL.add(joints.footL);
    joints.hipR.add(joints.kneeR);
    joints.kneeR.add(joints.footR);

    // The joints are bones of one skinned mesh. Rest matrices are taken here, before any pose.
    this.root.updateMatrixWorld(true);
    const pivotInverse = new THREE.Matrix4().copy(this.pivot.matrixWorld).invert();
    const rest = JOINTS.map((name) => new THREE.Matrix4().multiplyMatrices(pivotInverse, joints[name].matrixWorld));
    if (!built.skinned) built.skinned = buildSkinnedBody(built.body, rest);
    this.skeleton = new THREE.Skeleton(
      JOINTS.map((name) => joints[name] as THREE.Bone),
      rest.map((matrix) => matrix.clone().invert()),
    );
    this.body = new THREE.SkinnedMesh(built.skinned, this.material);
    this.body.name = 'body';
    this.body.castShadow = this.castShadow;
    this.body.receiveShadow = false;
    this.pivot.add(this.body);
    this.body.bind(this.skeleton, new THREE.Matrix4());

    if (built.tie) this.accessories.tie = this.attachAccessory(joints.chest, built.tie, this.material);
    if (built.badge) this.accessories.badge = this.attachAccessory(joints.chest, built.badge, this.material);
    if (built.cap) this.accessories.cap = this.attachAccessory(joints.head, built.cap, this.material);
    if (built.mask) this.accessories.mask = this.attachAccessory(joints.head, built.mask, this.material);
    if (built.visorLens) {
      const lensColor = appearance.visorColor ?? PALETTE.arCyan;
      this.lensMaterial = new THREE.MeshStandardMaterial({
        color: 0x06222a,
        emissive: lensColor,
        emissiveIntensity: 1.5,
        roughness: 0.25,
        metalness: 0.1,
        side: THREE.DoubleSide,
      });
      const group = new THREE.Group();
      group.name = 'visor';
      const lens = this.mesh(built.visorLens, this.lensMaterial);
      lens.castShadow = false;
      group.add(lens);
      if (built.visorFrame) {
        group.add(this.mesh(built.visorFrame, this.material));
      }
      joints.head.add(group);
      this.accessories.visor = group;
    }

    this.heldAnchor.name = 'held';
    joints.handR.add(this.heldAnchor);
    this.accessories.held = this.heldAnchor;
    if (appearance.held) this.setHeld(appearance.held);

    if (options.blobShadow ?? true) {
      this.blob = factory.blobShadowMesh();
      this.blob.scale.setScalar(this.scale * (m.wide > 1.1 ? 1.25 : 1));
      this.root.add(this.blob);
    }

    this.anim = factory.getAnimation('idle') as CharacterAnimation;
    this.animDuration = this.anim.duration;
    this.ctx = { time: 0, u: 0, phase: 0, speed: 0, holding: !!appearance.held, seed };
    this.phase = seed * Math.PI * 2;
    this.evaluate(0);
  }

  // ---- animation -----------------------------------------------------------------------------

  /** Id of the animation currently playing. */
  get current(): AnimationId {
    return this.anim.id;
  }

  /** Seconds into the current animation. */
  get time(): number {
    return this.animTime;
  }

  /** 0..1 progress of a one-shot animation (always 0 for loops). */
  get progress(): number {
    return this.anim.loop ? 0 : Math.min(1, this.animTime / this.animDuration);
  }

  /** True when a one-shot has reached its end (and holds its last pose or moved to `next`). */
  get finished(): boolean {
    return !this.anim.loop && this.animTime >= this.animDuration;
  }

  /**
   * Starts an animation with a cross-fade from the current pose. Unknown ids are ignored with a
   * warning. Playing the loop that is already running does nothing unless `restart` is set.
   */
  play(id: AnimationId, options: PlayOptions = {}): void {
    const next = this.factory.getAnimation(id);
    if (!next) {
      console.warn(`[CharacterRig] unknown animation "${id}"`);
      return;
    }
    const restart = options.restart ?? !next.loop;
    if (next === this.anim && !restart) {
      if (options.duration !== undefined) this.animDuration = options.duration;
      return;
    }
    this.poseFrom.copy(this.poseOut);
    this.anim = next;
    this.animTime = 0;
    this.animDuration = Math.max(1e-3, options.duration ?? next.duration);
    this.fadeDuration = options.fade ?? next.fade ?? 0.12;
    this.fadeTime = 0;
  }

  /** Locomotion cycle phase in radians; it grows with the distance covered and a foot lands about every PI. */
  get stridePhase(): number {
    return this.phase;
  }

  /** Speed on the floor plane in m/s; drives the cadence of walk/run/sprint. */
  setSpeed(metresPerSecond: number): void {
    this.speed = metresPerSecond;
  }

  /** Small additive whole-body lean (banking into turns, bracing against acceleration), radians. */
  setLean(roll: number, pitch: number): void {
    this.leanRoll = roll;
    this.leanPitch = pitch;
  }

  /** Advances the animation by dt seconds and applies the pose to the joints. */
  update(dt: number): void {
    if (this.disposed) return;
    if (dt > 0) {
      this.animTime += dt;
      // Stride length grows with speed, so cadence rises more slowly than speed.
      const strideCycle = 1.25 + 0.36 * this.speed;
      this.phase += (Math.max(this.speed, 0.6) * dt * Math.PI * 2) / strideCycle;
      if (this.phase > Math.PI * 2000) this.phase -= Math.PI * 2000;
      if (this.fadeTime < this.fadeDuration) this.fadeTime += dt;
      if (!this.anim.loop && this.animTime >= this.animDuration && this.anim.next) {
        const follow = this.factory.getAnimation(this.anim.next);
        if (follow) {
          // The blend starts from the last pose of the clip that just ended and the time left
          // over carries on, so one long frame (a slow device, a debug step of two seconds)
          // ends in the same pose as many short ones.
          const over = this.animTime - this.animDuration;
          const a = this.ctx;
          a.time = this.animDuration;
          a.u = 1;
          a.phase = this.phase;
          a.speed = this.speed;
          this.poseFrom.reset();
          this.anim.evaluate(this.poseFrom, a);
          this.anim = follow;
          this.animTime = over;
          this.animDuration = follow.duration;
          this.fadeDuration = follow.fade ?? 0.15;
          this.fadeTime = Math.min(over, this.fadeDuration);
        }
      }
      if (this.flashLeft > 0) {
        this.flashLeft = Math.max(0, this.flashLeft - dt);
        const k = this.flashDuration > 0 ? this.flashLeft / this.flashDuration : 0;
        this.material.emissive.copy(FLASH_BLACK).lerp(this.flashColor, k);
      }
    }
    this.evaluate(dt);
  }

  // ---- look ----------------------------------------------------------------------------------

  /** Shows/hides an accessory that was built for this appearance. Returns false when it has none. */
  setAccessory(accessory: Accessory, visible: boolean): boolean {
    const o = this.accessories[accessory];
    if (!o) return false;
    o.visible = visible;
    if (accessory === 'held') this.ctx.holding = visible && this.heldKind !== null;
    return true;
  }

  /**
   * Hides (or shows again) the humanoid itself - body, accessories and held prop - while the joints,
   * the animation state, attachments and the blob shadow stay. For characters that bring their own
   * model (EnemyTypeDefinition.createBody).
   */
  setBodyVisible(visible: boolean): void {
    this.body.visible = visible;
    for (const o of Object.values(this.accessories)) if (o) o.visible = visible;
  }

  hasAccessory(accessory: Accessory): boolean {
    return !!this.accessories[accessory];
  }

  /** Swaps the prop in the right hand (null = empty hand). */
  setHeld(kind: HeldProp | null): void {
    if (kind === this.heldKind) return;
    if (this.heldMesh) {
      this.heldAnchor.remove(this.heldMesh);
      this.heldMesh = null;
    }
    this.heldKind = kind;
    if (kind) {
      const geo = this.factory.heldPropGeometry(kind);
      if (geo) {
        this.heldMesh = this.mesh(geo, this.material);
        this.heldAnchor.add(this.heldMesh);
      }
    }
    if (this.ctx) this.ctx.holding = kind !== null && this.heldAnchor.visible;
  }

  get held(): HeldProp | null {
    return this.heldKind;
  }

  /** Brightness of the visor lens (0 = off, 1.5 = default glow). */
  setVisorGlow(intensity: number): void {
    if (this.lensMaterial) this.lensMaterial.emissiveIntensity = intensity;
  }

  /** Brief emissive flash of the whole body (hit feedback). */
  flash(color: number, duration = 0.12): void {
    this.flashColor.set(color);
    this.flashDuration = duration;
    this.flashLeft = duration;
    this.material.emissive.copy(this.flashColor);
  }

  /** 0..1; below 1 the character is drawn transparent (fade-out of knocked-out enemies). */
  setOpacity(opacity: number): void {
    const transparent = opacity < 0.999;
    if (this.material.transparent !== transparent) {
      this.material.transparent = transparent;
      this.material.needsUpdate = true;
    }
    this.material.opacity = opacity;
    if (this.lensMaterial) {
      this.lensMaterial.transparent = transparent;
      this.lensMaterial.opacity = opacity;
    }
    if (this.blob) this.blob.visible = opacity > 0.2;
  }

  setBlobShadow(visible: boolean): void {
    if (this.blob) this.blob.visible = visible;
  }

  /** World position of a joint (call after the scene graph was updated this frame). */
  getJointWorldPosition(joint: JointName, out: THREE.Vector3): THREE.Vector3 {
    return this.joints[joint].getWorldPosition(out);
  }

  /** Parents an object to a joint (hats, markers, effects). */
  attach(joint: JointName, object: THREE.Object3D): void {
    this.joints[joint].add(object);
  }

  /** Removes the rig from its parent and frees its own materials (shared geometry stays cached). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.root.removeFromParent();
    this.material.dispose();
    this.lensMaterial?.dispose();
    this.skeleton.dispose();
  }

  // ---- internals -----------------------------------------------------------------------------

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = this.castShadow;
    mesh.receiveShadow = false;
    return mesh;
  }

  private attachAccessory(joint: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
    const mesh = this.mesh(geometry, material);
    joint.add(mesh);
    return mesh;
  }

  private evaluate(_dt: number): void {
    const a = this.ctx;
    a.time = this.animTime;
    a.u = this.anim.loop
      ? (this.animTime % this.animDuration) / this.animDuration
      : Math.min(1, this.animTime / this.animDuration);
    a.phase = this.phase;
    a.speed = this.speed;
    this.poseTarget.reset();
    this.anim.evaluate(this.poseTarget, a);

    if (this.fadeTime < this.fadeDuration && this.fadeDuration > 0) {
      const t = this.fadeTime / this.fadeDuration;
      this.poseOut.lerpPoses(this.poseFrom, this.poseTarget, t * t * (3 - 2 * t));
    } else {
      this.poseOut.copy(this.poseTarget);
    }
    this.applyPose(this.poseOut);
  }

  private applyPose(pose: Pose): void {
    const d = pose.data;
    for (let i = 0; i < JOINTS.length; i++) {
      const joint = this.joints[JOINTS[i] as JointName];
      joint.rotation.set(d[i * 3] as number, d[i * 3 + 1] as number, d[i * 3 + 2] as number);
    }
    this.joints.hips.position.set(pose.hipsX, this.hipsRest + pose.hipsY, pose.hipsZ);
    this.pivot.position.y = pose.rootY * this.scale;
    this.pivot.rotation.set(pose.rootPitch + this.leanPitch, pose.rootYaw, pose.rootRoll + this.leanRoll);
  }
}
