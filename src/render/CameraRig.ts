import * as THREE from 'three';
import { angleDelta, clamp, damp, lerp, wrapAngle, type Vec3 } from '../core/types';
import { CollisionLayer, createRayHit, type CollisionWorld } from '../level/CollisionWorld';

/**
 * Third-person follow camera.
 *
 * - Orbit: yaw/pitch are changed by the look vector (mouse drag, right stick, touch drag).
 * - Auto-align: while the hero moves and the player has not touched the camera for a moment,
 *   the yaw eases behind the hero's facing (gently, never fights the player).
 * - Never clips through walls: a padded 3D ray from the hero's head to the wanted camera position
 *   pulls the camera in when something is in between; it snaps in at once and eases back out.
 *   When a wall leaves less than `squeezeDistance`, the camera also rises and looks down over
 *   the hero instead of sitting on his back.
 * - Combat framing: while setCombatFocus() names an opponent, the camera looks down more steeply,
 *   moves over the hero's shoulder and looks a little towards the opponent, so the enemy being
 *   hit, the floor telegraph and a knocked-out body are not hidden behind the hero.
 * - Portrait screens: farther back, steeper, with the hero above the middle of the screen (the
 *   lower part belongs to the touch controls).
 * - Deterministic: the logical state is advanced in fixedUpdate(); frameUpdate() only
 *   interpolates between the last two simulation states and adds screen shake.
 *
 * Yaw convention: the direction the camera LOOKS along, same as character facing
 * (0 = +Z). "Camera-relative" movement uses `yaw`: forward = (sin yaw, cos yaw).
 */
export interface CameraFollowTarget {
  /** Feet position on the floor plane. */
  x: number;
  z: number;
  /** Facing yaw and current planar speed (m/s), used for auto-align. */
  facing: number;
  speed: number;
}

export interface CameraRigConfig {
  fov: number;
  /** Follow distance and its zoom limits, metres. */
  distance: number;
  minDistance: number;
  maxDistance: number;
  /** Pitch: angle above the horizon the camera looks DOWN from, radians, and its limits. */
  pitch: number;
  minPitch: number;
  maxPitch: number;
  /** Height above the hero's feet the camera looks at. */
  targetHeight: number;
  /** How fast the pivot catches up with the hero (1/s). */
  followSharpness: number;
  /** Seconds without look input before auto-align starts. */
  autoAlignDelay: number;
  /** Auto-align strength (1/s). 0 disables it. */
  autoAlignRate: number;
  /** Keep this far from walls, metres. */
  collisionPadding: number;
  /** How fast the camera eases back out after being pushed in (1/s). */
  pullOutSharpness: number;
  /** Combat framing: the least pitch while an opponent is near, radians. */
  combatPitch: number;
  /** Combat framing: sideways shift of the view over the hero's right shoulder, metres. */
  combatShoulder: number;
  /** Combat framing: how far the look-at point may move from the hero towards the opponent, metres. */
  combatLookAhead: number;
  /** Combat framing: an opponent within this distance of the hero switches it on, metres. */
  combatRadius: number;
  /** Combat framing: blend speed in and out (1/s). */
  combatBlendRate: number;
  /** Below this wall-limited distance the camera starts to rise over the hero, metres. */
  squeezeDistance: number;
  /** The pitch it rises to when fully squeezed, radians, and how much the pivot is raised, metres. */
  squeezePitch: number;
  squeezeLift: number;
  /** Under this distance the followed character starts to fade, so he never blocks the view. */
  fadeDistance: number;
  /** At this distance (and closer) the character is at `fadeOpacity`. */
  fadeNear: number;
  fadeOpacity: number;
  /** Portrait screens: extra distance (share of the distance), the least pitch, and how far below the hero's chest the camera aims (metres). */
  portraitDistance: number;
  portraitPitch: number;
  portraitDrop: number;
}

export const DEFAULT_CAMERA_CONFIG: Readonly<CameraRigConfig> = Object.freeze({
  fov: 52,
  distance: 7.2,
  minDistance: 3.6,
  maxDistance: 10.5,
  pitch: 0.42,
  minPitch: 0.08,
  maxPitch: 1.25,
  targetHeight: 1.45,
  followSharpness: 14,
  autoAlignDelay: 1.4,
  autoAlignRate: 1.1,
  collisionPadding: 0.28,
  pullOutSharpness: 5,
  combatPitch: 0.62,
  combatShoulder: 0.75,
  combatLookAhead: 1.5,
  combatRadius: 6,
  combatBlendRate: 2.5,
  squeezeDistance: 2.6,
  squeezePitch: 0.95,
  squeezeLift: 0.45,
  fadeDistance: 1.6,
  fadeNear: 0.8,
  fadeOpacity: 0.3,
  portraitDistance: 0.28,
  portraitPitch: 0.6,
  portraitDrop: 1.0,
});

export type CameraMode = 'follow' | 'orbit' | 'fixed';

interface CameraState {
  px: number;
  py: number;
  pz: number;
  tx: number;
  ty: number;
  tz: number;
}

const hit = createRayHit();

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly config: CameraRigConfig;
  /** Look direction yaw (see class comment). Read this for camera-relative movement. */
  yaw = Math.PI;
  pitch: number;
  /** Wanted follow distance (zoom). */
  distance: number;
  mode: CameraMode = 'follow';
  /** Multiplies screen shake; set below 1 for the "reduce flashing" option. */
  shakeScale = 1;

  private world: CollisionWorld | null = null;
  private ceiling = Infinity;
  private target: CameraFollowTarget | null = null;
  private pivotX = 0;
  private pivotZ = 0;
  private currentDistance: number;
  private sinceLook = 99;
  private focus: { x: number; z: number } | null = null;
  private combatBlend = 0;
  private squeeze = 0;
  private aheadX = 0;
  private aheadZ = 0;
  private readonly prev: CameraState = { px: 0, py: 5, pz: 8, tx: 0, ty: 1, tz: 0 };
  private readonly curr: CameraState = { px: 0, py: 5, pz: 8, tx: 0, ty: 1, tz: 0 };
  private snapNext = true;

  private orbitCenter: Vec3 = { x: 0, y: 1.5, z: 0 };
  private orbitRadius = 14;
  private orbitHeight = 5;
  private orbitSpeed = 0.06;
  private orbitAngle = 0;

  private shakeAmp = 0;
  private shakeLeft = 0;
  private shakeDuration = 0;
  private shakeTime = 0;
  private fovKick = 0;
  private fovKickTarget = 0;
  private readonly lookAt = new THREE.Vector3();

  constructor(aspect = 16 / 9, config: Partial<CameraRigConfig> = {}) {
    this.config = { ...DEFAULT_CAMERA_CONFIG, ...config };
    this.pitch = this.config.pitch;
    this.distance = this.config.distance;
    this.currentDistance = this.distance;
    this.camera = new THREE.PerspectiveCamera(this.config.fov, aspect, 0.1, 220);
    this.camera.position.set(0, 5, 8);
  }

  // ---- setup ---------------------------------------------------------------------------------

  /**
   * The collision world used to keep the camera out of walls, the ceiling height and, optionally,
   * the height the camera must stay under (FloorSurfaces.cameraHeight: lamps, hanging signs).
   */
  setWorld(world: CollisionWorld | null, ceilingHeight = Infinity, maxHeight = Infinity): void {
    this.world = world;
    // The camera keeps 0.35 m under the ceiling and under whatever the floor says hangs from it.
    this.ceiling = Math.min(ceilingHeight - 0.35, maxHeight);
  }

  /** Follows a target (the hero). The camera snaps to it on the next update. */
  follow(target: CameraFollowTarget | null, yaw?: number): void {
    this.target = target;
    this.mode = 'follow';
    if (yaw !== undefined) this.yaw = wrapAngle(yaw);
    this.snapNext = true;
  }

  /** Slow fly-around of a point (main menu backdrop). Time-driven, advanced in frameUpdate. */
  orbit(center: Vec3, radius: number, height: number, speed = 0.06, startAngle = 0): void {
    this.mode = 'orbit';
    this.orbitCenter = { ...center };
    this.orbitRadius = radius;
    this.orbitHeight = height;
    this.orbitSpeed = speed;
    this.orbitAngle = startAngle;
    this.applyOrbit();
  }

  /** Fixed shot (debug views, cut-scenes). */
  setFixed(position: Vec3, lookAt: Vec3): void {
    this.mode = 'fixed';
    this.curr.px = position.x;
    this.curr.py = position.y;
    this.curr.pz = position.z;
    this.curr.tx = lookAt.x;
    this.curr.ty = lookAt.y;
    this.curr.tz = lookAt.z;
    Object.assign(this.prev, this.curr);
    this.apply(1);
  }

  setAspect(aspect: number): void {
    if (!(aspect > 0)) return;
    this.camera.aspect = aspect;
    // Narrow (portrait) screens get a wider vertical field of view so the hero keeps some room.
    this.camera.fov = aspect < 1 ? Math.min(78, this.config.fov + (1 - aspect) * 40) : this.config.fov;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Combat framing: the opponent the view should keep visible (the hero's target, else the
   * nearest enemy within config.combatRadius), or null when nobody is near. Call once per step.
   */
  setCombatFocus(point: { x: number; z: number } | null): void {
    this.focus = point;
  }

  /**
   * Opacity the followed character should be drawn with: 1 at a normal distance, fading towards
   * config.fadeOpacity when a wall leaves the camera only a step behind him.
   */
  get subjectOpacity(): number {
    if (this.mode !== 'follow') return 1;
    const cfg = this.config;
    const k = clamp((this.currentDistance - cfg.fadeNear) / Math.max(1e-3, cfg.fadeDistance - cfg.fadeNear), 0, 1);
    return cfg.fadeOpacity + (1 - cfg.fadeOpacity) * k;
  }

  /** 0..1: how much of the combat framing is applied right now. */
  get combatFraming(): number {
    return this.combatBlend;
  }

  /** 0..1 on portrait screens (0 = landscape, 1 = aspect 0.5 or narrower). */
  private get portrait(): number {
    const aspect = this.camera.aspect;
    return aspect < 1 ? clamp((1 - aspect) / 0.5, 0, 1) : 0;
  }

  /** Jumps to the wanted position without smoothing (teleports, floor load). */
  snap(): void {
    this.snapNext = true;
  }

  // ---- gameplay hooks --------------------------------------------------------------------------

  /** Screen shake: amplitude in metres, duration in seconds. Scaled by shakeScale. */
  shake(amplitude: number, duration: number): void {
    if (amplitude * this.shakeScale <= 0) return;
    if (amplitude >= this.shakeAmp * (this.shakeLeft / Math.max(1e-3, this.shakeDuration))) {
      this.shakeAmp = amplitude;
      this.shakeDuration = duration;
      this.shakeLeft = duration;
    }
  }

  /** Extra field of view in degrees that eases in/out (sprint, dash). */
  setFovKick(degrees: number): void {
    this.fovKickTarget = degrees;
  }

  /** Planar forward of the camera (unit vector), for camera-relative input. */
  getForward(out: { x: number; z: number }): { x: number; z: number } {
    out.x = Math.sin(this.yaw);
    out.z = Math.cos(this.yaw);
    return out;
  }

  // ---- updates ---------------------------------------------------------------------------------

  /**
   * One simulation step. lookX/lookY: look delta in radians (x = look right, y = look up),
   * zoom: zoom steps (positive = closer).
   */
  fixedUpdate(dt: number, lookX = 0, lookY = 0, zoom = 0): void {
    if (this.mode !== 'follow' || !this.target) return;
    const cfg = this.config;
    const t = this.target;

    if (lookX !== 0 || lookY !== 0) {
      this.yaw = wrapAngle(this.yaw - lookX);
      this.pitch = clamp(this.pitch - lookY, cfg.minPitch, cfg.maxPitch);
      this.sinceLook = 0;
    } else {
      this.sinceLook += dt;
    }
    if (zoom !== 0) this.distance = clamp(this.distance - zoom * 0.6, cfg.minDistance, cfg.maxDistance);

    // Gentle auto-align behind the hero while moving. Running towards the camera does not swing it.
    if (cfg.autoAlignRate > 0 && this.sinceLook > cfg.autoAlignDelay && t.speed > 1.5) {
      const d = angleDelta(this.yaw, t.facing);
      const ad = Math.abs(d);
      if (ad > 0.02 && ad < 2.5) {
        const ease = Math.min(1, (this.sinceLook - cfg.autoAlignDelay) / 0.8);
        const strength = Math.sin(Math.min(ad, Math.PI / 2)) * (ad > Math.PI / 2 ? 1 - (ad - Math.PI / 2) / 1.0 : 1);
        this.yaw = wrapAngle(this.yaw + Math.sign(d) * Math.max(0, strength) * cfg.autoAlignRate * ease * dt);
      }
    }

    if (this.snapNext) {
      this.pivotX = t.x;
      this.pivotZ = t.z;
    } else {
      const k = damp(cfg.followSharpness, dt);
      this.pivotX = lerp(this.pivotX, t.x, k);
      this.pivotZ = lerp(this.pivotZ, t.z, k);
    }

    // ---- combat framing: blend in while an opponent is near ----
    const focus = this.focus;
    const wantBlend = focus ? 1 : 0;
    if (this.snapNext) this.combatBlend = wantBlend;
    else if (this.combatBlend !== wantBlend) {
      const step = cfg.combatBlendRate * dt;
      this.combatBlend = wantBlend > this.combatBlend ? Math.min(wantBlend, this.combatBlend + step) : Math.max(wantBlend, this.combatBlend - step);
    }
    // Smoothstep: no visible start or stop of the move.
    const blend = this.combatBlend * this.combatBlend * (3 - 2 * this.combatBlend);
    let aheadX = 0;
    let aheadZ = 0;
    if (focus) {
      aheadX = (focus.x - t.x) * 0.5;
      aheadZ = (focus.z - t.z) * 0.5;
      const len = Math.hypot(aheadX, aheadZ);
      if (len > cfg.combatLookAhead) {
        aheadX *= cfg.combatLookAhead / len;
        aheadZ *= cfg.combatLookAhead / len;
      }
    }
    if (this.snapNext) {
      this.aheadX = aheadX;
      this.aheadZ = aheadZ;
    } else {
      const k = damp(5, dt);
      this.aheadX = lerp(this.aheadX, aheadX, k);
      this.aheadZ = lerp(this.aheadZ, aheadZ, k);
    }

    const portrait = this.portrait;
    const wanted = this.distance * (1 + cfg.portraitDistance * portrait);
    let pitch = this.pitch;
    pitch += Math.max(0, cfg.combatPitch - pitch) * blend;
    pitch += Math.max(0, cfg.portraitPitch - pitch) * portrait;
    if (portrait > 0 && Number.isFinite(this.ceiling)) {
      // A tall screen is narrow: seeing the flanks needs distance more than it needs a steep
      // view. Where the room is too low for both, the automatic rise gives way (never below
      // the player's own pitch) and the camera keeps its distance.
      const fits = Math.asin(clamp((this.ceiling - cfg.targetHeight) / Math.max(0.1, wanted), 0, 1));
      const relaxed = Math.max(this.pitch, Math.min(pitch, fits));
      pitch += (relaxed - pitch) * portrait;
    }

    // The camera's right-hand side on the floor plane, and the point it orbits.
    const rightX = -Math.cos(this.yaw);
    const rightZ = Math.sin(this.yaw);
    const shoulder = cfg.combatShoulder * blend;
    const pivotX = this.pivotX + rightX * shoulder;
    const pivotZ = this.pivotZ + rightZ * shoulder;

    // First pass at the wanted pitch tells how much room the walls leave.
    let pivotY = cfg.targetHeight;
    let room = this.room(pivotX, pivotY, pivotZ, pitch, wanted);
    const squeezeWanted = clamp((cfg.squeezeDistance - room) / Math.max(0.1, cfg.squeezeDistance - 1), 0, 1);
    this.squeeze = this.snapNext ? squeezeWanted : lerp(this.squeeze, squeezeWanted, damp(6, dt));
    if (this.squeeze > 0.01) {
      // Pressed against a wall: rise and look down over the hero rather than fill the frame with his back.
      pitch += Math.max(0, cfg.squeezePitch - pitch) * this.squeeze;
      pivotY += cfg.squeezeLift * this.squeeze;
      room = this.room(pivotX, pivotY, pivotZ, pitch, wanted);
    }
    const allowed = room;
    if (this.snapNext || allowed < this.currentDistance) this.currentDistance = allowed;
    else this.currentDistance = lerp(this.currentDistance, allowed, damp(cfg.pullOutSharpness, dt));

    const cp = Math.cos(pitch);
    // Unit vector from the pivot towards the camera.
    const dx = -Math.sin(this.yaw) * cp;
    const dy = Math.sin(pitch);
    const dz = -Math.cos(this.yaw) * cp;

    Object.assign(this.prev, this.curr);
    this.curr.px = pivotX + dx * this.currentDistance;
    this.curr.py = pivotY + dy * this.currentDistance;
    this.curr.pz = pivotZ + dz * this.currentDistance;
    this.curr.tx = pivotX + this.aheadX * blend;
    // Portrait: aim below the hero's chest, so he stands above the middle of the screen.
    this.curr.ty = pivotY - cfg.portraitDrop * portrait;
    this.curr.tz = pivotZ + this.aheadZ * blend;
    if (this.snapNext) {
      Object.assign(this.prev, this.curr);
      this.snapNext = false;
    }
  }

  /** How far the camera may sit from the pivot at `pitch` before the ceiling or a wall stops it. */
  private room(pivotX: number, pivotY: number, pivotZ: number, pitch: number, wanted: number): number {
    const cp = Math.cos(pitch);
    const dx = -Math.sin(this.yaw) * cp;
    const dy = Math.sin(pitch);
    const dz = -Math.cos(this.yaw) * cp;
    let allowed = wanted;
    if (dy > 1e-4 && Number.isFinite(this.ceiling)) {
      allowed = Math.min(allowed, Math.max(0.6, (this.ceiling - pivotY) / dy));
    }
    if (this.world) {
      const pad = this.config.collisionPadding;
      if (this.world.raycast3(pivotX, pivotY, pivotZ, dx, dy, dz, allowed + pad, CollisionLayer.Camera, hit, pad)) {
        allowed = Math.max(0.6, Math.min(allowed, hit.distance - 0.05));
      }
    }
    return allowed;
  }

  /** Once per rendered frame: interpolate, orbit, shake. `visualDt` is 0 while paused. */
  frameUpdate(visualDt: number, alpha: number): void {
    if (this.mode === 'orbit') {
      this.orbitAngle += this.orbitSpeed * visualDt;
      this.applyOrbit();
      return;
    }
    if (this.fovKick !== this.fovKickTarget) {
      this.fovKick = lerp(this.fovKick, this.fovKickTarget, damp(8, visualDt));
      if (Math.abs(this.fovKick - this.fovKickTarget) < 0.01) this.fovKick = this.fovKickTarget;
      const base = this.camera.aspect < 1 ? Math.min(78, this.config.fov + (1 - this.camera.aspect) * 40) : this.config.fov;
      this.camera.fov = base + this.fovKick;
      this.camera.updateProjectionMatrix();
    }
    this.apply(this.mode === 'follow' ? alpha : 1);
    if (this.shakeLeft > 0 && this.shakeScale > 0) {
      this.shakeLeft = Math.max(0, this.shakeLeft - visualDt);
      this.shakeTime += visualDt;
      const k = (this.shakeLeft / Math.max(1e-3, this.shakeDuration)) * this.shakeAmp * this.shakeScale;
      const t = this.shakeTime;
      this.camera.position.x += Math.sin(t * 61.3) * k;
      this.camera.position.y += Math.sin(t * 47.7 + 1.3) * k * 0.8;
      this.camera.position.z += Math.cos(t * 53.1 + 0.4) * k;
    }
  }

  /** Current simulated camera position and look-at point (for snapshots). */
  describe(): { position: Vec3; target: Vec3; yaw: number; pitch: number; distance: number; mode: CameraMode; combat: number } {
    return {
      combat: this.combatBlend,
      position: { x: this.curr.px, y: this.curr.py, z: this.curr.pz },
      target: { x: this.curr.tx, y: this.curr.ty, z: this.curr.tz },
      yaw: this.yaw,
      pitch: this.pitch,
      distance: this.currentDistance,
      mode: this.mode,
    };
  }

  private applyOrbit(): void {
    const c = this.orbitCenter;
    this.curr.px = c.x + Math.sin(this.orbitAngle) * this.orbitRadius;
    this.curr.py = this.orbitHeight;
    this.curr.pz = c.z + Math.cos(this.orbitAngle) * this.orbitRadius;
    this.curr.tx = c.x;
    this.curr.ty = c.y;
    this.curr.tz = c.z;
    Object.assign(this.prev, this.curr);
    this.apply(1);
  }

  private apply(alpha: number): void {
    const a = clamp(alpha, 0, 1);
    const p = this.prev;
    const c = this.curr;
    this.camera.position.set(lerp(p.px, c.px, a), lerp(p.py, c.py, a), lerp(p.pz, c.pz, a));
    this.lookAt.set(lerp(p.tx, c.tx, a), lerp(p.ty, c.ty, a), lerp(p.tz, c.tz, a));
    this.camera.lookAt(this.lookAt);
  }
}
