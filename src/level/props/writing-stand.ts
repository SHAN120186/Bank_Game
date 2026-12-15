import { LAYERS_LOW } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';
import { bankersLamp } from './_parts';

export interface WritingStandParams {
  width: number;
  depth: number;
}

/** Free-standing writing island where customers fill in slips. Chest-high cover from every side. */
export default defineProp<WritingStandParams>('writingStand', { width: 2, depth: 0.8 }, (pb, p) => {
  const w = p.width;
  const d = p.depth;
  const top = 1.08;
  pb.box('marbleDark', w + 0.04, 0.12, d + 0.04, 0, 0.06, 0);
  pb.box('woodDark', w - 0.1, top - 0.18, d - 0.1, 0, 0.12 + (top - 0.18) / 2, 0);
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) pb.box('woodMid', w / 2 - 0.22, top - 0.5, 0.03, (sx * (w - 0.1)) / 4, 0.56, sz * (d / 2 - 0.04));
  }
  pb.box('marbleDark', w + 0.1, 0.06, d + 0.1, 0, top - 0.03, 0);
  pb.box('woodDark', w - 0.3, 0.16, 0.06, 0, top + 0.08, 0);
  bankersLamp(pb, -w * 0.3, top, 0);
  bankersLamp(pb, w * 0.3, top, 0);
  for (const sz of [-1, 1]) {
    pb.box('paper', 0.2, 0.03, 0.14, -0.1, top + 0.015, sz * 0.22, { rotY: 0.15 * sz });
    pb.cylinder('brass', 0.03, 0.035, 0.09, 0.25, top + 0.045, sz * 0.2, { segments: 8 });
  }
  pb.collideBox(w + 0.1, d + 0.1, 0, 0, { h: top, layers: LAYERS_LOW, tag: 'stand' });
});
