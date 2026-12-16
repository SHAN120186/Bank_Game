import { CollisionLayer, LAYERS_LOW } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';

export interface PlantParams {
  /** Overall height in metres. */
  height: number;
  pot: 'ceramic' | 'terracotta' | 'brass';
}

/** Potted plant with broad leaves. Small low obstacle. */
export default defineProp<PlantParams>('plant', { height: 1.7, pot: 'ceramic' }, (pb, p) => {
  const s = p.height / 1.7;
  const potH = 0.5 * s;
  pb.cylinder(p.pot, 0.3 * s, 0.21 * s, potH, 0, potH / 2, 0, { segments: 12 });
  pb.cylinder(p.pot, 0.33 * s, 0.33 * s, 0.05 * s, 0, potH, 0, { segments: 12 });
  pb.cylinder('rubber', 0.27 * s, 0.27 * s, 0.02, 0, potH + 0.02 * s, 0, { segments: 12, castShadow: false });
  pb.cylinder('woodLight', 0.025 * s, 0.035 * s, 0.6 * s, 0, potH + 0.3 * s, 0, { segments: 6 });
  const base = potH + 0.35 * s;
  const leaves = 11;
  for (let i = 0; i < leaves; i++) {
    const ring = i % 3;
    const tilt = (ring === 0 ? 0.95 : ring === 1 ? 0.6 : 0.25) + pb.rng.range(-0.1, 0.1);
    const around = (i / leaves) * Math.PI * 2 + pb.rng.range(-0.25, 0.25);
    const len = (ring === 0 ? 0.75 : ring === 1 ? 0.95 : 1.05) * s * pb.rng.range(0.9, 1.1);
    const startY = base + (ring === 0 ? 0 : ring === 1 ? 0.12 : 0.25) * s;
    // Direction of the blade: up, tilted outwards by `tilt`, turned by `around`.
    const dx = -Math.sin(tilt) * Math.cos(around);
    const dy = Math.cos(tilt);
    const dz = Math.sin(tilt) * Math.sin(around);
    pb.sphere(i % 4 === 0 ? 'plantLeafDark' : 'plantLeaf', 0.5, (dx * len) / 2, startY + (dy * len) / 2, (dz * len) / 2, {
      sx: 0.3 * s,
      sy: len,
      sz: 0.07 * s,
      segments: 7,
      rotZ: tilt,
      rotY: around,
    });
  }
  pb.collideCircle(0.33 * s, 0, 0, { h: Math.min(1.4, p.height), layers: LAYERS_LOW, tag: 'plant' });
  // The leaves stop nothing but the camera: it stays in front of them instead of sitting among them.
  pb.collideCircle(0.72 * s, 0, 0, { h: p.height + 0.15, layers: CollisionLayer.Camera, tag: 'plant-foliage' });
});
