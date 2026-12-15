import type { MaterialId } from '../../render/materials';
import type { PartOptions, PropBuilder } from '../LevelBuilder';

/** Rectangular frame (four bars) in the local XY plane, centred at (x, y, z). */
export function frame(
  pb: PropBuilder,
  material: MaterialId,
  w: number,
  h: number,
  bar: number,
  depth: number,
  x: number,
  y: number,
  z: number,
  opts: PartOptions = {},
): void {
  pb.box(material, bar, h, depth, x - w / 2 + bar / 2, y, z, opts);
  pb.box(material, bar, h, depth, x + w / 2 - bar / 2, y, z, opts);
  pb.box(material, w - bar * 2, bar, depth, x, y + h / 2 - bar / 2, z, opts);
  pb.box(material, w - bar * 2, bar, depth, x, y - h / 2 + bar / 2, z, opts);
}

/** Horizontal bar along local X (a rail). */
export function railX(pb: PropBuilder, material: MaterialId, radius: number, length: number, x: number, y: number, z: number): void {
  pb.cylinder(material, radius, radius, length, x, y, z, { rotZ: Math.PI / 2, segments: 8 });
}

/** A banker's desk lamp: brass stem with a green shade and a warm glow under it. Base at (x, y, z). */
export function bankersLamp(pb: PropBuilder, x: number, y: number, z: number): void {
  pb.cylinder('brass', 0.07, 0.085, 0.025, x, y + 0.0125, z, { segments: 10 });
  pb.cylinder('brass', 0.012, 0.012, 0.3, x, y + 0.17, z, { segments: 6 });
  pb.box('meridianGreen', 0.34, 0.09, 0.13, x, y + 0.345, z);
  pb.box('lampGlow', 0.28, 0.02, 0.09, x, y + 0.295, z, { castShadow: false });
}

/** A flat monitor on a stand; the screen faces local +Z unless `faceBack` is set. Base at (x, y, z). */
export function monitor(pb: PropBuilder, x: number, y: number, z: number, faceBack = false): void {
  const dir = faceBack ? -1 : 1;
  pb.box('blackMetal', 0.2, 0.015, 0.14, x, y + 0.008, z);
  pb.box('blackMetal', 0.04, 0.16, 0.03, x, y + 0.09, z - dir * 0.02);
  pb.box('blackMetal', 0.52, 0.32, 0.03, x, y + 0.32, z);
  pb.box('screenGlow', 0.47, 0.27, 0.006, x, y + 0.32, z + dir * 0.017, { castShadow: false });
}
