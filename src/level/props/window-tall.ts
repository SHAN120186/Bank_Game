import { CollisionLayer } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';
import { addSunShaft } from './_lightShaft';

export interface WindowTallParams {
  /** Width of the wall gap the window fills. */
  width: number;
  /** Height of the glazed opening and of its sill above the floor. */
  height: number;
  sill: number;
  /** Thickness of the wall it sits in. */
  wallDepth: number;
  /** Vertical glazing bars. */
  mullions: number;
}

/**
 * Tall window that fills a gap left in a wall: sill wall, lintel, bronze glazing bars, glass, the
 * bright sky behind it and the daylight falling into the room. The room is on the local +Z side.
 * Blocks movement, shots and the camera but not sight.
 */
export default defineProp<WindowTallParams>('windowTall', { width: 3.4, height: 4.8, sill: 0.9, wallDepth: 0.6, mullions: 2 }, (pb, p) => {
  const H = pb.ceilingHeight;
  const w = p.width;
  const d = p.wallDepth;
  const top = Math.min(H - 0.5, p.sill + p.height);
  const h = top - p.sill;
  const cy = p.sill + h / 2;

  // Wall below and above the opening, with the same base board and cornice as plain walls.
  pb.box('marbleWall', w, p.sill, d, 0, p.sill / 2, 0);
  pb.box('marbleDark', w, 0.3, d + 0.07, 0, 0.15, 0);
  pb.box('marbleDark', w + 0.16, 0.08, d + 0.26, 0, p.sill + 0.04, 0);
  pb.box('marbleWall', w, H - top, d, 0, (H + top) / 2, 0);
  pb.box('plaster', w, 0.24, d + 0.14, 0, H - 0.12, 0);
  // Stone reveal around the opening.
  pb.box('marbleColumn', 0.14, h, d + 0.1, -w / 2 + 0.07, cy, 0);
  pb.box('marbleColumn', 0.14, h, d + 0.1, w / 2 - 0.07, cy, 0);
  pb.box('marbleColumn', w, 0.16, d + 0.1, 0, top - 0.08, 0);

  // Glazing bars.
  const gz = -0.08;
  const inner = w - 0.28;
  const bar = 0.07;
  pb.box('bronze', bar, h, 0.1, -inner / 2 + bar / 2, cy, gz);
  pb.box('bronze', bar, h, 0.1, inner / 2 - bar / 2, cy, gz);
  for (let i = 1; i <= p.mullions; i++) {
    pb.box('bronze', bar * 0.8, h, 0.08, -inner / 2 + (inner * i) / (p.mullions + 1), cy, gz);
  }
  const rows = Math.max(2, Math.round(h / 1.5));
  for (let i = 0; i <= rows; i++) {
    pb.box('bronze', inner, bar * 0.8, 0.08, 0, p.sill + 0.08 + ((h - 0.24) * i) / rows + 0.04, gz);
  }
  pb.quad('glassWindow', inner, h - 0.16, 0, cy, gz, { castShadow: false });
  // The sky outside.
  pb.quad('daylightGlow', w + 5, h + 4, 0, cy + 0.6, -(d / 2 + 1.4), { castShadow: false, receiveShadow: false });

  pb.collideBox(w, d, 0, 0, {
    h: H,
    layers: CollisionLayer.Move | CollisionLayer.Projectile | CollisionLayer.Camera | CollisionLayer.Nav,
    tag: 'window',
  });
  addSunShaft(pb, { x0: -inner / 2 + 0.05, x1: inner / 2 - 0.05, y0: p.sill + 0.12, y1: top - 0.2, z: d / 2 });
});
