import { LAYERS_LOW } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';

export interface ChairParams {
  /** 'office': swivel chair on a star base; 'visitor': four wooden legs. */
  style: 'office' | 'visitor';
  leather: 'green' | 'brown';
}

/** Chair facing local +Z. Small low obstacle. */
export default defineProp<ChairParams>('chair', { style: 'visitor', leather: 'green' }, (pb, p) => {
  const mat = p.leather === 'green' ? 'leatherGreen' : 'leatherBrown';
  const seatY = 0.47;
  pb.box(mat, 0.5, 0.1, 0.48, 0, seatY, 0);
  pb.box(mat, 0.48, 0.56, 0.09, 0, seatY + 0.36, -0.22, { rotX: -0.12 });
  if (p.style === 'office') {
    pb.cylinder('steel', 0.03, 0.03, seatY - 0.12, 0, (seatY - 0.02) / 2, 0, { segments: 8 });
    pb.box('blackMetal', 0.6, 0.04, 0.07, 0, 0.05, 0);
    pb.box('blackMetal', 0.07, 0.04, 0.6, 0, 0.05, 0);
    for (const sx of [-1, 1]) pb.box('blackMetal', 0.05, 0.03, 0.3, sx * 0.27, seatY + 0.2, -0.02);
  } else {
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) pb.box('woodDark', 0.05, seatY - 0.05, 0.05, sx * 0.21, (seatY - 0.05) / 2, sz * 0.2);
      pb.box('woodDark', 0.05, 0.05, 0.42, sx * 0.24, seatY + 0.22, -0.02);
      pb.box('woodDark', 0.05, 0.2, 0.05, sx * 0.24, seatY + 0.12, 0.17);
    }
  }
  pb.collideCircle(0.3, 0, 0, { h: 1, layers: LAYERS_LOW, tag: 'chair' });
});
