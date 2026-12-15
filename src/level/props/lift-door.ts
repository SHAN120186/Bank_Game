import * as THREE from 'three';
import { PALETTE } from '../../render/materials';
import { LAYERS_SOLID } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';
import { mergeBoxes, SlidingDoor } from './_slidingDoor';

export interface LiftDoorParams {
  /** Width of the wall gap the lift front fills. */
  width: number;
  /** Clear width and height of the doorway. */
  doorWidth: number;
  height: number;
  wallDepth: number;
}

/**
 * Lift front in a dark marble surround with a lit cabin behind steel doors. Fills a wall gap;
 * the room is on local +Z. Registers a DoorHandle under the placement id (closed by default,
 * opened by the exit logic). The hero cannot enter the cabin.
 */
export default defineProp<LiftDoorParams>('liftDoor', { width: 3.6, doorWidth: 2.2, height: 2.7, wallDepth: 0.6 }, (pb, p) => {
  const H = pb.ceilingHeight;
  const d = p.wallDepth;
  const side = (p.width - p.doorWidth) / 2;
  const surroundTop = p.height + 0.95;

  // Surround.
  for (const sx of [-1, 1]) pb.box('marbleDark', side, surroundTop, d + 0.2, sx * (p.doorWidth / 2 + side / 2), surroundTop / 2, 0);
  pb.box('marbleDark', p.doorWidth, surroundTop - p.height, d + 0.2, 0, (surroundTop + p.height) / 2, 0);
  pb.box('brass', p.doorWidth + 0.12, 0.06, d + 0.26, 0, p.height + 0.03, 0);
  for (const sx of [-1, 1]) pb.box('brass', 0.06, p.height, d + 0.26, sx * (p.doorWidth / 2 + 0.03), p.height / 2, 0);
  if (H > surroundTop) {
    pb.box('marbleWall', p.width, H - surroundTop, d, 0, (H + surroundTop) / 2, 0);
    pb.box('plaster', p.width, 0.24, d + 0.14, 0, H - 0.12, 0);
  }
  // Floor indicator above the doors: a dark plate with lit segments and an arrow.
  const iy = p.height + 0.5;
  const iz = d / 2 + 0.105;
  pb.box('blackMetal', 1.1, 0.36, 0.05, 0, iy, d / 2 + 0.1);
  for (let i = -2; i <= 2; i++) pb.box(i === 0 ? 'liftGlow' : 'bronze', 0.12, 0.16, 0.02, i * 0.19, iy, iz + 0.025, { castShadow: false });
  // Call panel on the right-hand side of the surround.
  const px = p.doorWidth / 2 + side / 2;
  pb.box('brass', 0.16, 0.34, 0.03, px, 1.2, d / 2 + 0.115);
  pb.cylinder('liftGlow', 0.035, 0.035, 0.02, px, 1.27, d / 2 + 0.135, { rotX: Math.PI / 2, segments: 10, castShadow: false });
  pb.cylinder('bronze', 0.035, 0.035, 0.02, px, 1.13, d / 2 + 0.135, { rotX: Math.PI / 2, segments: 10, castShadow: false });

  // Cabin behind the doors.
  const cabD = 1.9;
  const cz = -(d / 2 + cabD / 2) + 0.1;
  const cabW = p.doorWidth + 0.5;
  pb.box('woodDark', cabW, 0.06, cabD, 0, -0.03, cz, { castShadow: false });
  pb.box('woodMid', cabW, p.height + 0.2, 0.08, 0, (p.height + 0.2) / 2, cz - cabD / 2, { castShadow: false });
  for (const sx of [-1, 1]) pb.box('woodMid', 0.08, p.height + 0.2, cabD, (sx * cabW) / 2, (p.height + 0.2) / 2, cz, { castShadow: false });
  pb.box('plaster', cabW, 0.06, cabD, 0, p.height + 0.17, cz, { castShadow: false });
  pb.box('lampGlow', cabW * 0.6, 0.03, cabD * 0.5, 0, p.height + 0.13, cz, { castShadow: false });
  pb.box('steel', cabW * 0.7, 1.1, 0.02, 0, 1.6, cz - cabD / 2 + 0.06, { castShadow: false });
  pb.cylinder('brass', 0.025, 0.025, cabW * 0.8, 0, 0.95, cz - cabD / 2 + 0.14, { rotZ: Math.PI / 2, segments: 8, castShadow: false });
  pb.light({ type: 'point', x: 0, y: p.height - 0.4, z: cz, color: PALETTE.lampWarm, intensity: 14, distance: 6, decay: 2, priority: -5 });

  // Doors.
  const leafW = p.doorWidth / 2;
  const makeLeaf = (sx: number): THREE.Group => {
    const leaf = new THREE.Group();
    const cx = (sx * leafW) / 2;
    const panel = new THREE.Mesh(mergeBoxes([[leafW, p.height, 0.05, cx, p.height / 2, 0]]), pb.materials.get('steel'));
    panel.castShadow = true;
    panel.receiveShadow = true;
    const trim = new THREE.Mesh(
      mergeBoxes([
        [0.03, p.height - 0.3, 0.012, cx - sx * (leafW / 2 - 0.12), p.height / 2, 0.03],
        [leafW - 0.3, 0.03, 0.012, cx, p.height - 0.35, 0.03],
        [leafW - 0.3, 0.03, 0.012, cx, 0.35, 0.03],
      ]),
      pb.materials.get('brass'),
    );
    leaf.add(panel, trim);
    return leaf;
  };
  const group = new THREE.Group();
  const left = makeLeaf(-1);
  const right = makeLeaf(1);
  group.add(left, right);
  group.position.z = d / 2 - 0.12;
  const door = new SlidingDoor(pb.id, left, right, leafW - 0.04, [], { duration: 0.9 });
  pb.dynamic(group, {
    fixedUpdate: (dt) => door.fixedUpdate(dt),
    frameUpdate: () => door.frameUpdate(),
  });
  pb.door(door);

  pb.collideBox(p.width, d, 0, 0, { h: H, layers: LAYERS_SOLID, tag: 'lift' });
  pb.anchor('front', 0, 0, d / 2 + 0.9);
  pb.anchor('indicator', 0, iy, d / 2 + 0.2);
});
