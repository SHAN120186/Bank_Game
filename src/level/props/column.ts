import { defineProp } from '../LevelBuilder';

export interface ColumnParams {
  /** Shaft radius at the base, metres. */
  radius: number;
  /** Total height; 0 = up to the ceiling. */
  height: number;
}

/** Marble column on a round plinth. Solid cover: blocks movement, sight, shots and the camera. */
export default defineProp<ColumnParams>('column', { radius: 0.42, height: 0 }, (pb, p) => {
  const H = p.height > 0 ? p.height : pb.ceilingHeight;
  const r = p.radius;
  const seg = 20;
  // Round plinth, so the circular collider matches what is seen.
  pb.cylinder('marbleDark', r * 1.56, r * 1.6, 0.22, 0, 0.11, 0, { segments: seg });
  pb.cylinder('marbleColumn', r * 1.26, r * 1.44, 0.17, 0, 0.305, 0, { segments: seg });
  pb.cylinder('brass', r * 1.1, r * 1.1, 0.05, 0, 0.415, 0, { segments: seg });
  const capital = 0.46;
  const abacus = 0.2;
  const shaftBottom = 0.44;
  const shaftTop = H - capital - abacus;
  pb.cylinder('marbleColumn', r * 0.86, r, shaftTop - shaftBottom, 0, (shaftBottom + shaftTop) / 2, 0, { segments: seg });
  pb.cylinder('brass', r * 0.93, r * 0.93, 0.05, 0, shaftTop - 0.03, 0, { segments: seg });
  pb.cylinder('marbleColumn', r * 1.5, r * 0.9, capital, 0, shaftTop + capital / 2, 0, { segments: seg });
  pb.box('marbleColumn', r * 3.3, abacus, r * 3.3, 0, H - abacus / 2, 0);
  pb.collideCircle(r * 1.6, 0, 0, { h: H, tag: 'column' });
});
