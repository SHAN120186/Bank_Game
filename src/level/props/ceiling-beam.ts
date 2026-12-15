import { CollisionLayer } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';

export interface CeilingBeamParams {
  /** Length along local X. */
  length: number;
  width: number;
  /** How far it hangs below the ceiling. */
  drop: number;
}

/** Plaster ceiling beam with a gilded edge. Only the camera collides with it. */
export default defineProp<CeilingBeamParams>('ceilingBeam', { length: 10, width: 0.8, drop: 0.5 }, (pb, p) => {
  const H = pb.ceilingHeight;
  pb.box('plaster', p.length, p.drop, p.width, 0, H - p.drop / 2, 0);
  pb.box('meridianGold', p.length, 0.04, p.width + 0.06, 0, H - p.drop - 0.02, 0, { castShadow: false });
  pb.collideBox(p.length, p.width, 0, 0, { y: H - p.drop - 0.04, h: p.drop + 0.04, layers: CollisionLayer.Camera, tag: 'beam' });
});
