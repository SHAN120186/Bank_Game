import { LAYERS_LOW } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';

export interface CabinetWallParams {
  /** Length along local X. */
  width: number;
  height: number;
  depth: number;
}

/** Wall of wooden filing drawers with brass pulls; back against a wall, front on local +Z. */
export default defineProp<CabinetWallParams>('cabinetWall', { width: 4, height: 2.1, depth: 0.5 }, (pb, p) => {
  const w = p.width;
  const z = p.depth / 2;
  pb.box('marbleDark', w, 0.1, p.depth, 0, 0.05, z);
  pb.box('woodDark', w, p.height - 0.1, p.depth - 0.02, 0, 0.1 + (p.height - 0.1) / 2, z - 0.01);
  pb.box('woodDark', w + 0.06, 0.06, p.depth + 0.05, 0, p.height + 0.03, z);
  const cols = Math.max(2, Math.round(w / 0.75));
  const rows = Math.max(2, Math.round((p.height - 0.2) / 0.48));
  const cw = (w - 0.1) / cols;
  const rh = (p.height - 0.25) / rows;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const x = -w / 2 + 0.05 + cw * (c + 0.5);
      const y = 0.17 + rh * (r + 0.5);
      pb.box('woodMid', cw - 0.06, rh - 0.06, 0.025, x, y, p.depth, { castShadow: false });
      pb.box('brass', 0.16, 0.025, 0.03, x, y, p.depth + 0.02, { castShadow: false });
    }
  }
  pb.collideBox(w, p.depth + 0.03, 0, z, { h: p.height, layers: LAYERS_LOW, tag: 'cabinet' });
});
