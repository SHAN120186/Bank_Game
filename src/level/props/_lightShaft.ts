import * as THREE from 'three';
import type { PropBuilder } from '../LevelBuilder';

export interface SunOpening {
  /** Opening rectangle in the prop's local space, on the room-side face of the wall. */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z: number;
}

function quad(positions: number[], uvs: number[], indices: number[], p: number[][], uv: number[][]): void {
  const base = positions.length / 3;
  for (let i = 0; i < 4; i++) {
    const v = p[i] as number[];
    const t = uv[i] as number[];
    positions.push(v[0] as number, v[1] as number, v[2] as number);
    uvs.push(t[0] as number, t[1] as number);
  }
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * Daylight coming through an opening (window, glazed door): additive "god ray" curtains from the
 * opening down to the floor along the floor's sun direction, plus a soft bright patch on the floor.
 * The patch is only shown when shadow maps are off (with shadows the real sun draws it); the
 * level toggles both with the quality preset. Does nothing when the sun is behind the wall.
 */
export function addSunShaft(pb: PropBuilder, o: SunOpening): void {
  const sun = pb.floor.environment.sun;
  if (!sun) return;
  const len = Math.hypot(sun.direction.x, sun.direction.y, sun.direction.z) || 1;
  // Direction the light travels, in the prop's local space.
  const l = pb.dirToLocal(-sun.direction.x / len, -sun.direction.z / len);
  const ly = -sun.direction.y / len;
  if (ly > -0.15 || l.z < 0.12) return;

  const floorY = 0.035;
  const hit = (x: number, y: number): number[] => {
    const t = (y - floorY) / -ly;
    return [x + l.x * t, floorY, o.z + l.z * t];
  };
  const tl = [o.x0, o.y1, o.z];
  const tr = [o.x1, o.y1, o.z];
  const bl = [o.x0, o.y0, o.z];
  const br = [o.x1, o.y0, o.z];
  const ftl = hit(o.x0, o.y1);
  const ftr = hit(o.x1, o.y1);
  const fbl = hit(o.x0, o.y0);
  const fbr = hit(o.x1, o.y0);

  // Shafts: v = 0 at the opening (bright), v = 1 at the floor (faded out).
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const curtain = (x: number): void => {
    quad(positions, uvs, indices, [[x, o.y1, o.z], [x, o.y0, o.z], hit(x, o.y0), hit(x, o.y1)], [[0.3, 0], [0.7, 0], [0.7, 1], [0.3, 1]]);
  };
  const steps = Math.max(2, Math.round((o.x1 - o.x0) / 0.85));
  for (let i = 0; i <= steps; i++) curtain(o.x0 + ((o.x1 - o.x0) * i) / steps);
  quad(positions, uvs, indices, [tl, tr, ftr, ftl], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  quad(positions, uvs, indices, [bl, br, fbr, fbl], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  const shaft = new THREE.BufferGeometry();
  shaft.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  shaft.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  shaft.setIndex(indices);
  shaft.computeVertexNormals();
  pb.geometry('lightShaft', shaft, 0, 0, 0, { castShadow: false, receiveShadow: false });

  // Floor patch: a parallelogram, slightly larger than the lit area so its soft edge reads.
  const grow = 0.35;
  const patch = new THREE.BufferGeometry();
  const pp: number[] = [];
  const pu: number[] = [];
  const pi: number[] = [];
  quad(
    pp,
    pu,
    pi,
    [
      [fbl[0] as number - grow, floorY, fbl[2] as number - grow],
      [fbr[0] as number + grow, floorY, fbr[2] as number - grow],
      [ftr[0] as number + grow, floorY, ftr[2] as number + grow],
      [ftl[0] as number - grow, floorY, ftl[2] as number + grow],
    ],
    [[0, 0], [1, 0], [1, 1], [0, 1]],
  );
  patch.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
  patch.setAttribute('uv', new THREE.Float32BufferAttribute(pu, 2));
  patch.setIndex(pi);
  patch.computeVertexNormals();
  pb.geometry('sunPatch', patch, 0, 0, 0, { castShadow: false, receiveShadow: false });
}
