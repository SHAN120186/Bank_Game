import { defineProp } from '../LevelBuilder';

export interface VentGrateParams {
  width: number;
  height: number;
  /** Height of the lower edge above the floor. */
  base: number;
}

/** Ventilation grate set into a wall (front on local +Z). Purely visual; vents are gameplay data. */
export default defineProp<VentGrateParams>('ventGrate', { width: 0.95, height: 0.62, base: 0.16 }, (pb, p) => {
  const cy = p.base + p.height / 2;
  pb.box('blackMetal', p.width, p.height, 0.03, 0, cy, 0.015, { castShadow: false });
  pb.box('steel', p.width + 0.08, 0.05, 0.05, 0, p.base + p.height + 0.005, 0.025, { castShadow: false });
  pb.box('steel', p.width + 0.08, 0.05, 0.05, 0, p.base - 0.005, 0.025, { castShadow: false });
  for (const sx of [-1, 1]) pb.box('steel', 0.05, p.height, 0.05, sx * (p.width / 2 + 0.015), cy, 0.025, { castShadow: false });
  const slats = Math.max(3, Math.round(p.height / 0.09));
  for (let i = 1; i < slats; i++) {
    pb.box('steel', p.width - 0.04, 0.018, 0.05, 0, p.base + (p.height * i) / slats, 0.035, { rotX: 0.5, castShadow: false });
  }
  pb.anchor('centre', 0, cy, 0.1);
});
