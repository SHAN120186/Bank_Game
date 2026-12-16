import { PALETTE } from '../../render/materials';
import { CollisionLayer } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';

export interface PendantLampParams {
  /** Length of the rod from the ceiling to the lamp. */
  drop: number;
  /** Scale of the lamp body. */
  size: number;
  /** 'cone': brass shade; 'globe': opal glass ball. */
  style: 'cone' | 'globe';
  /** Candela of the real light (0 = emissive only). */
  intensity: number;
  /** Priority within the quality preset's light budget. */
  priority: number;
  /** Radius of the warm pool painted on the floor (0 = none). */
  pool: number;
}

/**
 * Brass pendant lamp hanging from the ceiling. Nothing walks into it; its only collider is for
 * the camera, from the bottom of the lamp up, so an orbiting camera never ends up inside the shade.
 */
export default defineProp<PendantLampParams>(
  'pendantLamp',
  { drop: 2.4, size: 1, style: 'cone', intensity: 55, priority: 0, pool: 3.2 },
  (pb, p) => {
    const H = pb.ceilingHeight;
    const s = p.size;
    const y = H - p.drop;
    pb.cylinder('brass', 0.13, 0.15, 0.06, 0, H - 0.03, 0, { segments: 10 });
    pb.cylinder('brass', 0.016, 0.016, p.drop, 0, H - p.drop / 2, 0, { segments: 6, castShadow: false });
    if (p.style === 'globe') {
      pb.cylinder('brass', 0.14 * s, 0.2 * s, 0.1 * s, 0, y - 0.02 * s, 0, { segments: 12 });
      pb.sphere('lampGlow', 0.3 * s, 0, y - 0.34 * s, 0, { segments: 14, castShadow: false });
      pb.cylinder('brass', 0.04 * s, 0.01, 0.1 * s, 0, y - 0.68 * s, 0, { segments: 8 });
    } else {
      pb.cylinder('brass', 0.09 * s, 0.46 * s, 0.3 * s, 0, y - 0.15 * s, 0, { segments: 16 });
      pb.cylinder('brass', 0.47 * s, 0.47 * s, 0.03 * s, 0, y - 0.31 * s, 0, { segments: 16, open: true });
      pb.cylinder('lampGlow', 0.4 * s, 0.4 * s, 0.02, 0, y - 0.3 * s, 0, { segments: 16, castShadow: false });
      pb.sphere('lampGlow', 0.13 * s, 0, y - 0.3 * s, 0, { segments: 10, castShadow: false });
    }
    const bottom = y - (p.style === 'globe' ? 0.75 : 0.45) * s;
    pb.collideCircle((p.style === 'globe' ? 0.32 : 0.5) * s, 0, 0, { y: bottom, h: H - bottom, layers: CollisionLayer.Camera, tag: 'lamp' });
    if (p.pool > 0) pb.plane('lightPool', p.pool * 2, p.pool * 2, 0, 0.04, 0, { castShadow: false, receiveShadow: false });
    if (p.intensity > 0) {
      pb.light({ type: 'point', x: 0, y: y - 0.55 * s, z: 0, color: PALETTE.lampWarm, intensity: p.intensity, distance: 13, decay: 2, priority: p.priority });
    }
  },
);
