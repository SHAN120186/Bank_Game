import { LAYERS_LOW } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';

export interface BenchParams {
  width: number;
  /** With a back rest (seat faces local +Z) or a flat bench usable from both sides. */
  back: boolean;
  leather: 'green' | 'brown';
}

/** Upholstered waiting bench on a wooden frame. Low cover. */
export default defineProp<BenchParams>('bench', { width: 2.4, back: true, leather: 'brown' }, (pb, p) => {
  const w = p.width;
  const mat = p.leather === 'green' ? 'leatherGreen' : 'leatherBrown';
  pb.box('woodDark', w, 0.12, 0.6, 0, 0.3, 0);
  for (const sx of [-1, 1]) pb.box('woodDark', 0.08, p.back ? 0.92 : 0.5, 0.64, sx * (w / 2 - 0.04), p.back ? 0.46 : 0.25, 0);
  const cushions = Math.max(2, Math.round(w / 0.8));
  const cw = (w - 0.16) / cushions;
  for (let i = 0; i < cushions; i++) {
    const x = -w / 2 + 0.08 + cw * (i + 0.5);
    pb.box(mat, cw - 0.03, 0.12, 0.54, x, 0.42, 0.01);
    if (p.back) pb.box(mat, cw - 0.03, 0.42, 0.1, x, 0.7, -0.24, { rotX: -0.1 });
  }
  if (p.back) pb.box('woodDark', w, 0.05, 0.1, 0, 0.93, -0.27);
  pb.collideBox(w, 0.64, 0, 0, { h: p.back ? 0.95 : 0.5, layers: LAYERS_LOW, tag: 'bench' });
});
