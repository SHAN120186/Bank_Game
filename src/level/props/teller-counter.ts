import { CollisionLayer, LAYERS_LOW } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';
import { bankersLamp, monitor, railX } from './_parts';

export interface TellerCounterParams {
  /** Length along local X. */
  width: number;
  /** Glass partition above the counter. */
  glass: boolean;
  /** Lit "open" indicator on the top rail. */
  open: boolean;
}

/**
 * One module of the teller line: dark wood counter with a stone top, brass foot rail and a glass
 * partition with a service opening. Customers stand on local +Z, the teller on -Z.
 * The counter is waist-high cover (blocks movement only); the glass stops shots.
 */
export default defineProp<TellerCounterParams>('tellerCounter', { width: 4, glass: true, open: true }, (pb, p) => {
  const w = p.width;
  const top = 1.06;
  // Body, plinth and stone top.
  pb.box('woodDark', w, 0.9, 0.8, 0, 0.55, -0.02);
  pb.box('marbleDark', w + 0.02, 0.1, 0.86, 0, 0.05, -0.02);
  pb.box('marbleDark', w + 0.04, 0.06, 0.98, 0, top - 0.03, 0);
  // Raised panels on the customer side.
  const panels = Math.max(2, Math.round(w / 1.3));
  const pw = (w - 0.2) / panels;
  for (let i = 0; i < panels; i++) {
    const x = -w / 2 + 0.1 + pw * (i + 0.5);
    pb.box('woodMid', pw - 0.16, 0.58, 0.03, x, 0.56, 0.385);
    pb.box('brass', pw - 0.16, 0.012, 0.035, x, 0.88, 0.385, { castShadow: false });
  }
  // Brass foot rail.
  railX(pb, 'brass', 0.028, w - 0.3, 0, 0.2, 0.5);
  for (const fx of [-0.42, 0, 0.42]) pb.box('brass', 0.03, 0.03, 0.14, fx * w, 0.2, 0.44);

  if (p.glass) {
    const gz = 0.18;
    const gh = 1.2;
    for (const sx of [-1, 1]) pb.box('brass', 0.05, gh, 0.05, sx * (w / 2 - 0.03), top + gh / 2, gz);
    pb.box('brass', w - 0.02, 0.05, 0.06, 0, top + gh, gz);
    const opening = 0.9;
    const slot = 0.34;
    const sideW = (w - 0.1 - opening) / 2;
    pb.quad('glass', w - 0.1, gh - slot - 0.03, 0, top + slot + (gh - slot) / 2, gz, { castShadow: false });
    for (const sx of [-1, 1]) pb.quad('glass', sideW, slot, sx * (opening / 2 + sideW / 2), top + slot / 2, gz, { castShadow: false });
    pb.box('brass', opening + 0.06, 0.03, 0.03, 0, top + slot, gz);
    pb.box('brass', opening - 0.1, 0.015, 0.32, 0, top + 0.008, gz, { castShadow: false });
    // "Open" indicator: a lit bar means open, a dark one closed (shape and position stay the same).
    pb.box('brass', 0.62, 0.17, 0.04, 0, top + gh + 0.11, gz);
    pb.box(p.open ? 'screenGlow' : 'bronze', 0.5, 0.07, 0.02, 0, top + gh + 0.11, gz + 0.026, { castShadow: false });
    pb.collideBox(w, 0.08, 0, gz, { y: top, h: gh, layers: CollisionLayer.Projectile, tag: 'glass' });
  }
  // The teller's side of the desk.
  monitor(pb, -w * 0.22, top, -0.2, true);
  pb.box('blackMetal', 0.42, 0.02, 0.15, -w * 0.22, top + 0.01, -0.38);
  bankersLamp(pb, w * 0.3, top, -0.15);
  pb.box('paper', 0.22, 0.04, 0.3, w * 0.1, top + 0.02, -0.25, { rotY: 0.2 });

  pb.collideBox(w, 0.98, 0, 0, { h: top, layers: LAYERS_LOW, tag: 'counter' });
  pb.anchor('teller', 0, 0, -1.05);
  pb.anchor('customer', 0, 0, 1.1);
});
