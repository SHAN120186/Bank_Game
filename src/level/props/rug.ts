import { defineProp } from '../LevelBuilder';

export interface RugParams {
  width: number;
  depth: number;
  color: 'green' | 'burgundy';
  /** Width of the gold border. */
  border: number;
}

/** Flat rug with a gold border. No collider. */
export default defineProp<RugParams>('rug', { width: 6, depth: 4, color: 'green', border: 0.22 }, (pb, p) => {
  pb.plane('rugBorder', p.width, p.depth, 0, 0.012, 0, { castShadow: false });
  pb.plane(p.color === 'green' ? 'rugGreen' : 'rugBurgundy', p.width - p.border * 2, p.depth - p.border * 2, 0, 0.02, 0, { castShadow: false });
});
