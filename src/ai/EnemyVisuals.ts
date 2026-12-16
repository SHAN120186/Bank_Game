import * as THREE from 'three';
import type { EnemyAttackDefinition } from '../configs/EnemyDefinition';
import type { IVfx, VfxHandle, VfxKind } from '../core/services';
import type { CharacterRig } from '../render/CharacterRig';
import { PALETTE } from '../render/materials';

const DEG = Math.PI / 180;
/** Line width of a telegraph outline in metres. */
const EDGE_WIDTH = 0.1;
/** Stars over a stunned enemy: how many, the ring's radius and its height above the head joint. */
const STAR_COUNT = 5;
const STAR_RING = 0.24;
const STAR_HEIGHT = 0.42;
/** The telegraph turns bright for this last part of the wind-up (0..1 of its progress). */
const TELEGRAPH_FLASH_FROM = 0.82;
const ORIGIN = Object.freeze({ x: 0, y: 0, z: 0 });

/**
 * Outline of a floor sector as one flat mesh: the outer arc and both straight sides. It uses the
 * mapping RingGeometry has once laid flat (angle -PI/2 points along +Z, the enemy's forward).
 */
function sectorOutline(inner: number, outer: number, start: number, length: number, width: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const push = (radius: number, angle: number): void => {
    positions.push(radius * Math.cos(angle), 0, -radius * Math.sin(angle));
  };
  const segments = 28;
  for (let i = 0; i <= segments; i++) {
    const angle = start + (length * i) / segments;
    push(outer - width, angle);
    push(outer, angle);
    if (i > 0) {
      const n = i * 2;
      indices.push(n - 2, n - 1, n + 1, n - 2, n + 1, n);
    }
  }
  for (const sign of [1, -1]) {
    const angle = sign === 1 ? start : start + length;
    const n = positions.length / 3;
    push(inner, angle);
    push(outer, angle);
    push(outer, angle + (sign * width) / outer);
    push(inner, angle + (sign * width) / inner);
    indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * Plain in-world cues of an enemy, built from a few shared meshes (no textures, so it also works
 * without a DOM):
 *
 *   "!" mark        above the head while the enemy is noticing the hero (Alert)
 *   telegraph       a sector on the floor that fills up during an attack's wind-up: its shape is
 *                   exactly the area the swing will hit (a lane for shots, a disc for area attacks)
 *   dizzy stars     circling over a stunned or knocked-out enemy
 *   zip ties        bright cuffs on the wrists once a knocked-out enemy has been tied up
 *
 * Every cue is a shape, never a colour alone.
 *
 * Hand-over: before drawing a cue the visuals ask `ctx.services.vfx.handles(kind)` for 'alertMark',
 * 'telegraph', 'stunStars' and 'zipTie'. When the VFX service says yes, the cue is spawned through
 * it (attached to the enemy's root, stopped through the handle) and the plain mesh is not built.
 * The flags `alertVisible`, `telegraphVisible`, `starsVisible` and `tied` follow what was asked for,
 * whoever draws it.
 *
 * EnemyVisualKit owns the shared geometry and materials (one per enemy manager); EnemyVisuals is
 * the per-enemy set of scene nodes.
 */
export class EnemyVisualKit {
  readonly markBar = new THREE.BoxGeometry(0.09, 0.3, 0.09);
  readonly markDot = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  readonly markMaterial = new THREE.MeshBasicMaterial({ color: PALETTE.arWarn, toneMapped: false });
  readonly markOutline = new THREE.MeshBasicMaterial({ color: 0x241405, side: THREE.BackSide, toneMapped: false });
  readonly star = new THREE.OctahedronGeometry(0.11, 0);
  readonly starMaterial = new THREE.MeshBasicMaterial({ color: PALETTE.meridianGold, toneMapped: false });
  readonly tie = new THREE.TorusGeometry(0.062, 0.02, 6, 12);
  readonly tieMaterial = new THREE.MeshBasicMaterial({ color: 0xfff6d8, toneMapped: false });
  /** Red-orange fill and a dark outline: readable on cream marble as well as on the green rug. */
  readonly telegraphFill = new THREE.MeshBasicMaterial({
    color: 0xff4a1c,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  readonly telegraphEdge = new THREE.MeshBasicMaterial({
    color: 0x3a0d05,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  /** The fill of the last moment before the swing: bright, so "now" reads without a timer. */
  readonly telegraphFlash = new THREE.MeshBasicMaterial({
    color: 0xffd24a,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  private readonly shapes = new Map<string, { fill: THREE.BufferGeometry; edge: THREE.BufferGeometry }>();

  /** Floor shape of an attack, in the enemy's local space (forward = +Z), cached per attack shape. */
  telegraphShape(attack: EnemyAttackDefinition, reach: number): { fill: THREE.BufferGeometry; edge: THREE.BufferGeometry } {
    const kind = attack.kind === 'projectile' ? 'lane' : attack.kind === 'area' ? 'disc' : 'sector';
    const arc = kind === 'disc' ? 360 : (attack.arc ?? 100);
    const size = kind === 'disc' ? (attack.radius ?? reach) : reach;
    const key = `${kind}:${arc}:${size.toFixed(2)}`;
    let shape = this.shapes.get(key);
    if (shape) return shape;
    if (kind === 'lane') {
      const length = Math.min(size, 9);
      const fill = new THREE.PlaneGeometry(0.34, length);
      fill.rotateX(-Math.PI / 2);
      fill.translate(0, 0, length / 2 + 0.4);
      const edge = new THREE.PlaneGeometry(0.5, 0.08);
      edge.rotateX(-Math.PI / 2);
      edge.translate(0, 0, length + 0.4);
      shape = { fill, edge };
    } else {
      // A ring sector lies in the XY plane; laid flat, its angle -PI/2 points along +Z (forward).
      const length = arc * DEG;
      const start = -Math.PI / 2 - length / 2;
      const inner = kind === 'disc' ? 0.05 : 0.45;
      const fill = new THREE.RingGeometry(inner, size, 28, 1, start, length);
      fill.rotateX(-Math.PI / 2);
      let edge: THREE.BufferGeometry;
      if (kind === 'disc') {
        edge = new THREE.RingGeometry(size - EDGE_WIDTH, size, 28, 1, start, length);
        edge.rotateX(-Math.PI / 2);
      } else {
        // The whole outline, sides included: an arc alone does not read as "this wedge".
        edge = sectorOutline(inner, size, start, length, EDGE_WIDTH);
      }
      shape = { fill, edge };
    }
    this.shapes.set(key, shape);
    return shape;
  }

  dispose(): void {
    this.markBar.dispose();
    this.markDot.dispose();
    this.markMaterial.dispose();
    this.markOutline.dispose();
    this.star.dispose();
    this.starMaterial.dispose();
    this.tie.dispose();
    this.tieMaterial.dispose();
    this.telegraphFill.dispose();
    this.telegraphEdge.dispose();
    this.telegraphFlash.dispose();
    for (const s of this.shapes.values()) {
      s.fill.dispose();
      s.edge.dispose();
    }
    this.shapes.clear();
  }
}

export class EnemyVisuals {
  private mark: THREE.Group | null = null;
  private stars: THREE.Group | null = null;
  private telegraph: THREE.Group | null = null;
  private fill: THREE.Mesh | null = null;
  private edge: THREE.Mesh | null = null;
  private ties: THREE.Mesh[] = [];
  private spin = 0;
  private pulse = 0;
  private alertOn = false;
  private telegraphOn = false;
  private starsOn = false;
  private tiedOn = false;
  private alertFx: VfxHandle | null = null;
  private telegraphFx: VfxHandle | null = null;
  private telegraphFxAttack: EnemyAttackDefinition | null = null;
  private starsFx: VfxHandle | null = null;

  /**
   * @param vfx returns the VFX service of the moment (ctx.services.vfx); omit it to always draw
   *            the plain cues.
   */
  constructor(
    private readonly kit: EnemyVisualKit,
    private readonly rig: CharacterRig,
    private readonly height: number,
    private readonly vfx: (() => IVfx) | null = null,
  ) {}

  get alertVisible(): boolean {
    return this.alertOn;
  }
  get telegraphVisible(): boolean {
    return this.telegraphOn;
  }
  get starsVisible(): boolean {
    return this.starsOn;
  }
  get tied(): boolean {
    return this.tiedOn;
  }

  setAlert(visible: boolean): void {
    this.alertOn = visible;
    const vfx = this.external('alertMark');
    if (vfx) {
      if (this.mark) this.mark.visible = false;
      if (visible && !this.alertFx?.alive) {
        this.alertFx = vfx.spawn('alertMark', ORIGIN, { attachTo: this.rig.root, height: this.height + 0.3 });
      } else if (!visible) {
        this.alertFx?.stop();
        this.alertFx = null;
      }
      return;
    }
    if (!visible && !this.mark) return;
    if (!this.mark) {
      const kit = this.kit;
      const g = new THREE.Group();
      g.name = 'alert-mark';
      const bar = new THREE.Mesh(kit.markBar, kit.markMaterial);
      bar.position.y = 0.3;
      const dot = new THREE.Mesh(kit.markDot, kit.markMaterial);
      const barOutline = new THREE.Mesh(kit.markBar, kit.markOutline);
      barOutline.position.y = 0.3;
      barOutline.scale.setScalar(1.45);
      const dotOutline = new THREE.Mesh(kit.markDot, kit.markOutline);
      dotOutline.scale.setScalar(1.45);
      g.add(bar, dot, barOutline, dotOutline);
      g.position.y = this.height + 0.3;
      this.rig.root.add(g);
      this.mark = g;
    }
    this.mark.visible = visible;
    if (visible) this.pulse = 0;
  }

  /** Shows the floor shape of `attack` filled up to `progress` (0..1); null hides it. */
  setTelegraph(attack: EnemyAttackDefinition | null, reach = 0, progress = 0): void {
    this.telegraphOn = attack !== null;
    const vfx = this.external('telegraph');
    if (vfx) {
      if (this.telegraph) this.telegraph.visible = false;
      if (!attack) {
        this.telegraphFx?.stop();
        this.telegraphFx = null;
        this.telegraphFxAttack = null;
        return;
      }
      if (this.telegraphFxAttack !== attack || !this.telegraphFx?.alive) {
        this.telegraphFx?.stop(0);
        this.telegraphFxAttack = attack;
        this.telegraphFx = vfx.spawn('telegraph', ORIGIN, {
          attachTo: this.rig.root,
          shape: attack.kind === 'projectile' ? 'lane' : attack.kind === 'area' ? 'disc' : 'sector',
          radius: attack.kind === 'area' ? (attack.radius ?? reach) : reach,
          arc: attack.kind === 'area' ? 360 : (attack.arc ?? 100),
          duration: attack.windup,
          progress,
        });
      } else {
        this.telegraphFx.update?.({ progress });
      }
      return;
    }
    if (!attack) {
      if (this.telegraph) this.telegraph.visible = false;
      return;
    }
    const kit = this.kit;
    const shape = kit.telegraphShape(attack, reach);
    if (!this.telegraph) {
      const g = new THREE.Group();
      g.name = 'attack-telegraph';
      g.position.y = 0.04;
      this.fill = new THREE.Mesh(shape.fill, kit.telegraphFill);
      this.edge = new THREE.Mesh(shape.edge, kit.telegraphEdge);
      this.fill.renderOrder = 3;
      this.edge.renderOrder = 4;
      g.add(this.fill, this.edge);
      this.rig.root.add(g);
      this.telegraph = g;
    }
    const fill = this.fill as THREE.Mesh;
    const edge = this.edge as THREE.Mesh;
    if (fill.geometry !== shape.fill) fill.geometry = shape.fill;
    if (edge.geometry !== shape.edge) edge.geometry = shape.edge;
    const p = Math.min(1, Math.max(0, progress));
    const k = 0.2 + 0.8 * p;
    // The lane fills along its length; sectors and discs grow outwards from the enemy.
    if (attack.kind === 'projectile') fill.scale.set(1, 1, k);
    else fill.scale.set(k, 1, k);
    // The last moment before the swing: the whole shape lights up.
    fill.material = p >= TELEGRAPH_FLASH_FROM ? kit.telegraphFlash : kit.telegraphFill;
    this.telegraph.visible = true;
  }

  setStars(visible: boolean): void {
    this.starsOn = visible;
    const vfx = this.external('stunStars');
    if (vfx) {
      if (this.stars) this.stars.visible = false;
      if (visible && !this.starsFx?.alive) {
        this.starsFx = vfx.spawn('stunStars', ORIGIN, { attachTo: this.rig.joints.head, height: STAR_HEIGHT, radius: STAR_RING });
      } else if (!visible) {
        this.starsFx?.stop();
        this.starsFx = null;
      }
      return;
    }
    if (!visible && !this.stars) return;
    if (!this.stars) {
      const g = new THREE.Group();
      g.name = 'dizzy-stars';
      for (let i = 0; i < STAR_COUNT; i++) {
        const m = new THREE.Mesh(this.kit.star, this.kit.starMaterial);
        const a = (i / STAR_COUNT) * Math.PI * 2;
        m.position.set(Math.cos(a) * STAR_RING, i % 2 === 0 ? 0 : 0.05, Math.sin(a) * STAR_RING);
        g.add(m);
      }
      // Attached to the head so the stars follow a body that is lying on the floor.
      g.position.y = STAR_HEIGHT;
      this.rig.attach('head', g);
      this.stars = g;
    }
    this.stars.visible = visible;
  }

  setTied(tied: boolean): void {
    const was = this.tiedOn;
    this.tiedOn = tied;
    // The ties themselves stay on the wrists; a VFX module adds its flash on top.
    if (tied && !was) this.external('zipTie')?.spawn('zipTie', ORIGIN, { attachTo: this.rig.root });
    if (!tied && this.ties.length === 0) return;
    if (this.ties.length === 0) {
      for (const joint of ['handL', 'handR'] as const) {
        const m = new THREE.Mesh(this.kit.tie, this.kit.tieMaterial);
        m.name = 'zip-tie';
        m.rotation.x = Math.PI / 2;
        m.position.y = 0.05;
        this.rig.attach(joint, m);
        this.ties.push(m);
      }
    }
    for (const m of this.ties) m.visible = tied;
  }

  hideAll(): void {
    this.setAlert(false);
    this.setTelegraph(null);
    this.setStars(false);
    this.setTied(false);
  }

  /** Once per rendered frame: small idle motion of the cues. */
  update(visualDt: number): void {
    if (this.stars?.visible) {
      this.spin += visualDt * 3.2;
      this.stars.rotation.y = this.spin;
    }
    if (this.mark?.visible) {
      this.pulse += visualDt;
      // Pops in, then bobs slightly.
      const pop = Math.min(1, this.pulse / 0.12);
      const s = 0.6 + 0.4 * pop + Math.sin(this.pulse * 9) * 0.05;
      this.mark.scale.setScalar(s);
      this.mark.rotation.y += visualDt * 2.4;
    }
  }

  dispose(): void {
    this.alertFx?.stop(0);
    this.telegraphFx?.stop(0);
    this.starsFx?.stop(0);
    this.alertFx = this.telegraphFx = this.starsFx = null;
    this.telegraphFxAttack = null;
    this.mark?.removeFromParent();
    this.stars?.removeFromParent();
    this.telegraph?.removeFromParent();
    for (const m of this.ties) m.removeFromParent();
    this.ties.length = 0;
    this.mark = this.stars = this.telegraph = null;
    this.fill = this.edge = null;
    this.alertOn = this.telegraphOn = this.starsOn = this.tiedOn = false;
  }

  /** The VFX service when it draws `kind` itself; null when the plain cue is to be used. */
  private external(kind: VfxKind): IVfx | null {
    const vfx = this.vfx?.();
    return vfx && vfx.handles(kind) ? vfx : null;
  }
}
