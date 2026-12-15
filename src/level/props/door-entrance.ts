import * as THREE from 'three';
import { CollisionLayer, LAYERS_GLASS, LAYERS_SOLID } from '../CollisionWorld';
import { defineProp } from '../LevelBuilder';
import { addSunShaft } from './_lightShaft';
import { frame } from './_parts';
import { mergeBoxes, SlidingDoor } from './_slidingDoor';

export interface DoorEntranceParams {
  /** Width of the wall gap the portal fills. */
  width: number;
  /** Height of the door leaves. */
  height: number;
  wallDepth: number;
  /** Width of the passage (both leaves together). */
  passage: number;
  /** Height of the glazed transom above the doors (0 = solid wall). */
  transom: number;
  /** Opens by itself for bodies that may pass (not for the hero, who must stay inside). */
  automatic: boolean;
}

/**
 * Glazed sliding entrance in a dark marble portal. Fills a wall gap; the room is on local +Z.
 * Registers a DoorHandle under the placement id. The doorway always stops the hero
 * (CollisionLayer.PlayerBlock) so the fight stays inside; robbers walk through once it is open.
 */
export default defineProp<DoorEntranceParams>(
  'doorEntrance',
  { width: 5.4, height: 3.2, wallDepth: 0.6, passage: 2.4, transom: 1.3, automatic: true },
  (pb, p) => {
    const H = pb.ceilingHeight;
    const d = p.wallDepth;
    const jamb = 0.45;
    const clear = p.width - jamb * 2;
    const side = Math.max(0, (clear - p.passage) / 2);
    const header = 0.3;
    const doorTop = p.height;
    const transomTop = doorTop + header + p.transom;

    // Portal.
    for (const sx of [-1, 1]) {
      pb.box('marbleDark', jamb, transomTop + 0.25, d + 0.24, (sx * (p.width - jamb)) / 2, (transomTop + 0.25) / 2, 0);
    }
    pb.box('marbleDark', clear, header, d + 0.16, 0, doorTop + header / 2, 0);
    pb.box('marbleDark', p.width, 0.25, d + 0.24, 0, transomTop + 0.125, 0);
    pb.box('brass', clear, 0.05, d + 0.2, 0, doorTop + header + 0.025, 0);
    if (H > transomTop + 0.25) {
      const wallH = H - transomTop - 0.25;
      pb.box('marbleWall', p.width, wallH, d, 0, transomTop + 0.25 + wallH / 2, 0);
      pb.box('plaster', p.width, 0.24, d + 0.14, 0, H - 0.12, 0);
    }
    // Transom glazing.
    if (p.transom > 0) {
      const ty = doorTop + header + p.transom / 2;
      frame(pb, 'bronze', clear, p.transom, 0.07, 0.1, 0, ty, 0);
      const bars = Math.max(1, Math.round(clear / 1.3));
      for (let i = 1; i < bars; i++) pb.box('bronze', 0.05, p.transom, 0.08, -clear / 2 + (clear * i) / bars, ty, 0);
      pb.quad('glassWindow', clear, p.transom, 0, ty, 0, { castShadow: false });
    }
    // Fixed glass side panels.
    for (const sx of [-1, 1]) {
      if (side < 0.2) break;
      const cx = sx * (p.passage / 2 + side / 2);
      frame(pb, 'bronze', side, doorTop, 0.08, 0.1, cx, doorTop / 2, -0.06);
      pb.quad('glass', side - 0.16, doorTop - 0.16, cx, doorTop / 2, -0.06, { castShadow: false });
      pb.collideBox(side, 0.2, cx, -0.06, { h: doorTop, layers: LAYERS_GLASS | CollisionLayer.Camera, tag: 'glass' });
    }
    // Threshold, door mat inside, step outside.
    pb.box('brass', clear, 0.02, d + 0.1, 0, 0.011, 0, { castShadow: false });
    pb.box('rubber', Math.min(clear, p.passage + 1.2), 0.016, 1.5, 0, 0.009, d / 2 + 0.85, { castShadow: false });
    pb.box('marbleDark', p.width + 1.6, 0.12, 3.2, 0, -0.07, -(d / 2 + 1.6), { castShadow: false });

    // Sliding leaves.
    const leafW = p.passage / 2;
    const bar = 0.09;
    const makeLeaf = (sx: number): THREE.Group => {
      const leaf = new THREE.Group();
      const cx = (sx * leafW) / 2;
      const frameGeo = mergeBoxes([
        [bar, doorTop, 0.06, cx - leafW / 2 + bar / 2, doorTop / 2, 0],
        [bar, doorTop, 0.06, cx + leafW / 2 - bar / 2, doorTop / 2, 0],
        [leafW - bar * 2, bar, 0.06, cx, doorTop - bar / 2, 0],
        [leafW - bar * 2, bar * 2.2, 0.06, cx, bar * 1.1, 0],
        [0.035, 0.9, 0.09, cx - (sx * (leafW / 2 - bar - 0.08)), 1.15, 0],
      ]);
      const frameMesh = new THREE.Mesh(frameGeo, pb.materials.get('bronze'));
      frameMesh.castShadow = true;
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(leafW - bar * 2, doorTop - bar * 3.2), pb.materials.get('glass'));
      glass.position.set(cx, doorTop / 2 + bar * 0.6, 0);
      glass.renderOrder = 2;
      leaf.add(frameMesh, glass);
      return leaf;
    };
    const group = new THREE.Group();
    const left = makeLeaf(-1);
    const right = makeLeaf(1);
    group.add(left, right);
    group.position.z = 0.04;

    const blocker = pb.collideBox(p.passage, 0.24, 0, 0.04, { h: doorTop, layers: LAYERS_GLASS | CollisionLayer.Camera, tag: 'door' });
    const centre = pb.toWorld(0, 0, 0);
    const door = new SlidingDoor(pb.id, left, right, side >= leafW ? leafW - 0.06 : leafW - 0.02, [blocker], {
      sensor: p.automatic ? { world: pb.world, x: centre.x, z: centre.z, radius: 2.6 } : undefined,
    });
    pb.dynamic(group, {
      fixedUpdate: (dt) => door.fixedUpdate(dt),
      frameUpdate: () => door.frameUpdate(),
    });
    pb.door(door);

    // Colliders: jambs, the wall above (camera only) and the fence that keeps the hero inside.
    for (const sx of [-1, 1]) pb.collideBox(jamb, d + 0.24, (sx * (p.width - jamb)) / 2, 0, { h: H, layers: LAYERS_SOLID, tag: 'wall' });
    pb.collideBox(p.width, d, 0, 0, { y: doorTop, h: H - doorTop, layers: CollisionLayer.Camera, tag: 'wall' });
    pb.collideBox(clear, d, 0, 0, { h: doorTop, layers: CollisionLayer.PlayerBlock | CollisionLayer.Camera, tag: 'doorway' });

    pb.anchor('inside', 0, 0, d / 2 + 1.6);
    pb.anchor('outside', 0, 0, -(d / 2 + 2.6));
    addSunShaft(pb, { x0: -clear / 2 + 0.1, x1: clear / 2 - 0.1, y0: 0.15, y1: (p.transom > 0 ? transomTop : doorTop) - 0.1, z: d / 2 });
  },
);
