import { LAYERS_LOW } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';
import { railX } from './_parts';

export interface CoffeeCornerParams {
  /** Length of the bar along local X. */
  width: number;
  /** Bar stools on the customer side. */
  stools: number;
}

/**
 * Coffee corner: a back unit with shelves against the wall (local -Z), a serving bar towards the
 * room (local +Z) with the espresso machine at its left end, and bar stools.
 * Footprint: `width` x 2.6 m, origin in the middle; put the back (z = -1.3) against a wall.
 * Anchors: 'machine' (where the coffee interactable goes), 'barista', 'customer'.
 */
export default defineProp<CoffeeCornerParams>('coffeeCorner', { width: 4.2, stools: 2 }, (pb, p) => {
  const w = p.width;
  const backZ = -1.0;
  const barZ = 0.5;
  const barTop = 1.1;

  // Back unit with stone top, against the wall.
  pb.box('marbleDark', w, 0.1, 0.6, 0, 0.05, backZ);
  pb.box('woodDark', w, 0.8, 0.58, 0, 0.5, backZ);
  pb.box('marbleDark', w + 0.04, 0.05, 0.64, 0, 0.925, backZ);
  const doors = Math.max(3, Math.round(w / 0.8));
  for (let i = 0; i < doors; i++) {
    const x = -w / 2 + (w / doors) * (i + 0.5);
    pb.box('woodMid', w / doors - 0.08, 0.62, 0.02, x, 0.5, backZ + 0.3, { castShadow: false });
    pb.box('brass', 0.02, 0.14, 0.03, x + w / doors / 2 - 0.1, 0.56, backZ + 0.32, { castShadow: false });
  }
  // Things on the back unit: grinder, jars, a tray of cups.
  pb.cylinder('blackMetal', 0.1, 0.12, 0.3, w * 0.32, 1.1, backZ, { segments: 10 });
  pb.cylinder('glass', 0.12, 0.08, 0.2, w * 0.32, 1.35, backZ, { segments: 10, castShadow: false });
  for (let i = 0; i < 4; i++) pb.cylinder(i % 2 ? 'terracotta' : 'ceramic', 0.07, 0.07, 0.2, -w * 0.36 + i * 0.2, 1.05, backZ - 0.08, { segments: 8 });
  pb.box('brass', 0.5, 0.02, 0.32, w * 0.02, 0.96, backZ);
  for (let i = 0; i < 3; i++) pb.cylinder('ceramic', 0.04, 0.03, 0.08, w * 0.02 - 0.14 + i * 0.14, 1.01, backZ, { segments: 8 });
  // Wall shelves and the menu board.
  for (const y of [1.75, 2.2]) {
    pb.box('woodMid', w - 0.5, 0.045, 0.28, 0, y, -1.15);
    for (const sx of [-1, 1]) pb.box('brass', 0.03, 0.2, 0.24, sx * (w / 2 - 0.45), y - 0.1, -1.15);
  }
  const jars = Math.round((w - 1) / 0.32);
  for (let i = 0; i < jars; i++) {
    const x = -(w - 1) / 2 + i * 0.32 + 0.1;
    const tall = pb.rng.range(0.16, 0.3);
    pb.cylinder(i % 3 === 0 ? 'terracotta' : i % 3 === 1 ? 'ceramic' : 'brass', 0.06, 0.06, tall, x, 1.775 + tall / 2, -1.15, { segments: 8 });
    if (i % 2 === 0) pb.cylinder('ceramic', 0.045, 0.035, 0.09, x + 0.1, 2.27, -1.15, { segments: 8 });
  }
  pb.box('blackMetal', 1.7, 0.85, 0.04, 0, 3.05, -1.26);
  pb.box('brass', 1.78, 0.04, 0.06, 0, 3.49, -1.26);
  pb.box('brass', 1.78, 0.04, 0.06, 0, 2.61, -1.26);
  for (let i = 0; i < 4; i++) pb.box('paper', 1.2 - (i % 2) * 0.3, 0.035, 0.01, -0.1 - (i % 2) * 0.15, 3.3 - i * 0.16, -1.235, { castShadow: false });

  // Serving bar towards the room.
  pb.box('marbleDark', w - 0.8, 0.1, 0.62, 0, 0.05, barZ);
  pb.box('woodDark', w - 0.8, barTop - 0.15, 0.6, 0, 0.1 + (barTop - 0.15) / 2, barZ);
  pb.box('marbleDark', w - 0.7, 0.05, 0.76, 0, barTop - 0.025, barZ);
  const panels = Math.max(3, Math.round((w - 0.8) / 0.8));
  for (let i = 0; i < panels; i++) {
    pb.box('woodMid', (w - 0.9) / panels - 0.1, 0.6, 0.025, -(w - 0.9) / 2 + ((w - 0.9) / panels) * (i + 0.5), 0.58, barZ + 0.31, { castShadow: false });
  }
  railX(pb, 'brass', 0.026, w - 1.1, 0, 0.22, barZ + 0.4);
  for (const sx of [-1, 0, 1]) pb.box('brass', 0.03, 0.03, 0.12, sx * (w / 2 - 0.75), 0.22, barZ + 0.35);

  // Espresso machine at the left end of the bar.
  const mx = -(w / 2 - 1.1);
  pb.box('steel', 0.72, 0.42, 0.46, mx, barTop + 0.26, barZ - 0.05);
  pb.box('blackMetal', 0.74, 0.07, 0.5, mx, barTop + 0.035, barZ - 0.05);
  pb.box('brass', 0.74, 0.03, 0.48, mx, barTop + 0.485, barZ - 0.05);
  for (const sx of [-1, 1]) {
    pb.cylinder('blackMetal', 0.05, 0.045, 0.07, mx + sx * 0.18, barTop + 0.16, barZ + 0.2, { segments: 8 });
    pb.cylinder('ceramic', 0.04, 0.03, 0.07, mx + sx * 0.18, barTop + 0.105, barZ + 0.2, { segments: 8 });
  }
  pb.box('lampGlow', 0.16, 0.035, 0.01, mx, barTop + 0.4, barZ + 0.185, { castShadow: false });
  for (let i = 0; i < 4; i++) pb.cylinder('ceramic', 0.04, 0.03, 0.07, mx - 0.24 + i * 0.16, barTop + 0.535, barZ - 0.08, { segments: 8 });
  // Pastry dome and a small till at the other end.
  const px = w / 2 - 1.2;
  pb.cylinder('brass', 0.24, 0.24, 0.02, px, barTop + 0.01, barZ, { segments: 14 });
  pb.sphere('glass', 0.22, px, barTop + 0.02, barZ, { sy: 0.9, segments: 12, castShadow: false });
  pb.cylinder('terracotta', 0.12, 0.13, 0.06, px, barTop + 0.05, barZ, { segments: 10 });
  pb.box('blackMetal', 0.3, 0.2, 0.26, px - 0.75, barTop + 0.1, barZ - 0.1);
  pb.box('screenGlow', 0.24, 0.12, 0.01, px - 0.75, barTop + 0.14, barZ - 0.235, { castShadow: false });

  // Stools on the customer side, clear of the machine.
  const stoolZ = barZ + 0.85;
  for (let i = 0; i < p.stools; i++) {
    const x = mx + 1.25 + i * 0.8;
    if (x > w / 2 - 0.5) break;
    pb.cylinder('steel', 0.2, 0.22, 0.03, x, 0.015, stoolZ, { segments: 12 });
    pb.cylinder('steel', 0.025, 0.025, 0.72, x, 0.38, stoolZ, { segments: 8 });
    pb.cylinder('leatherBrown', 0.19, 0.17, 0.09, x, 0.77, stoolZ, { segments: 12 });
    pb.collideCircle(0.22, x, stoolZ, { h: 0.82, layers: LAYERS_LOW, tag: 'stool' });
  }

  pb.collideBox(w + 0.04, 0.64, 0, backZ, { h: 1.0, layers: LAYERS_LOW, tag: 'counter' });
  pb.collideBox(w - 0.7, 0.76, 0, barZ, { h: barTop, layers: LAYERS_LOW, tag: 'counter' });
  pb.anchor('machine', mx, barTop + 0.3, barZ + 0.1);
  pb.anchor('barista', 0, 0, -0.25);
  pb.anchor('customer', mx, 0, barZ + 1.0);
});
