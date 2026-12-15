import { LAYERS_LOW } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';

export interface QueueLineParams {
  /** Length along local X. */
  length: number;
  /** Number of brass posts (at least 2). */
  posts: number;
}

/** Brass stanchions joined by a burgundy rope. Low obstacle along its whole length. */
export default defineProp<QueueLineParams>('queueLine', { length: 4, posts: 3 }, (pb, p) => {
  const n = Math.max(2, Math.round(p.posts));
  const span = p.length / (n - 1);
  for (let i = 0; i < n; i++) {
    const x = -p.length / 2 + span * i;
    pb.cylinder('brass', 0.15, 0.17, 0.035, x, 0.018, 0, { segments: 12 });
    pb.cylinder('brass', 0.024, 0.024, 0.92, x, 0.48, 0, { segments: 8 });
    pb.sphere('brass', 0.05, x, 0.97, 0, { segments: 8 });
    pb.collideCircle(0.17, x, 0, { h: 1, layers: LAYERS_LOW, tag: 'stanchion' });
    if (i === n - 1) break;
    // The rope sags a little: two straight halves meeting slightly lower in the middle.
    const sag = Math.min(0.14, span * 0.07);
    const half = Math.hypot(span / 2, sag);
    const angle = Math.atan2(sag, span / 2);
    pb.cylinder('rope', 0.018, 0.018, half, x + span * 0.25, 0.86 - sag / 2, 0, { rotZ: Math.PI / 2 + angle, segments: 6 });
    pb.cylinder('rope', 0.018, 0.018, half, x + span * 0.75, 0.86 - sag / 2, 0, { rotZ: Math.PI / 2 - angle, segments: 6 });
    pb.collideBox(span - 0.3, 0.08, x + span / 2, 0, { h: 0.9, layers: LAYERS_LOW, tag: 'rope' });
  }
});
