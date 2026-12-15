import { defineProp } from '../LevelBuilder';

export interface PilasterParams {
  width: number;
  /** How far it stands out of the wall (local +Z). */
  depth: number;
}

/** Flat marble pilaster against a wall; place it on the wall face with local +Z into the room. */
export default defineProp<PilasterParams>('pilaster', { width: 0.9, depth: 0.2 }, (pb, p) => {
  const H = pb.ceilingHeight;
  const z = p.depth / 2;
  pb.box('marbleDark', p.width + 0.16, 0.42, p.depth + 0.08, 0, 0.21, z + 0.04);
  pb.box('marbleColumn', p.width, H - 0.42 - 0.5, p.depth, 0, 0.42 + (H - 0.92) / 2, z);
  pb.box('brass', p.width + 0.04, 0.05, p.depth + 0.04, 0, H - 0.53, z + 0.02);
  pb.box('marbleColumn', p.width + 0.26, 0.5, p.depth + 0.14, 0, H - 0.25, z + 0.07);
  pb.collideBox(p.width + 0.16, p.depth + 0.08, 0, z + 0.04, { h: H, tag: 'pilaster' });
});
