import { LAYERS_LOW } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';
import { bankersLamp, monitor } from './_parts';

export interface DeskParams {
  width: number;
  depth: number;
  /** Monitor, lamp and papers on top. */
  dressed: boolean;
}

/** Consultant's desk. The visitor side is local +Z, the owner sits on -Z. Waist-high cover. */
export default defineProp<DeskParams>('desk', { width: 1.9, depth: 0.9, dressed: true }, (pb, p) => {
  const w = p.width;
  const d = p.depth;
  const top = 0.78;
  pb.box('woodDark', w, 0.05, d, 0, top - 0.025, 0);
  pb.box('leatherGreen', w - 0.5, 0.008, d - 0.3, 0, top + 0.004, -0.02, { castShadow: false });
  for (const sx of [-1, 1]) {
    pb.box('woodMid', 0.46, top - 0.05, d - 0.1, sx * (w / 2 - 0.25), (top - 0.05) / 2, 0);
    for (let i = 0; i < 3; i++) pb.box('brass', 0.14, 0.02, 0.02, sx * (w / 2 - 0.25), 0.2 + i * 0.2, -(d - 0.1) / 2 - 0.01, { castShadow: false });
  }
  pb.box('woodMid', w - 0.9, 0.5, 0.04, 0, top - 0.3, d / 2 - 0.1);
  if (p.dressed) {
    monitor(pb, -w * 0.2, top, -0.05, true);
    pb.box('blackMetal', 0.42, 0.02, 0.15, -w * 0.2, top + 0.01, -0.28);
    bankersLamp(pb, w * 0.32, top, 0.1);
    pb.box('paper', 0.22, 0.03, 0.3, w * 0.08, top + 0.015, 0.12, { rotY: -0.25 });
    pb.box('brass', 0.3, 0.07, 0.05, 0, top + 0.035, d / 2 - 0.08);
  }
  pb.collideBox(w, d, 0, 0, { h: top, layers: LAYERS_LOW, tag: 'desk' });
  pb.anchor('owner', 0, 0, -(d / 2 + 0.55));
  pb.anchor('visitor', 0, 0, d / 2 + 0.75);
});
