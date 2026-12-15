import * as THREE from 'three';
import { PALETTE } from '../../render/materials';
import { defineProp } from '../LevelBuilder';

export interface BankEmblemParams {
  /** Diameter of the emblem disc. */
  size: number;
  /** Bronze lettering under the emblem. */
  lettering: boolean;
}

const SIGN_MATERIAL = 'signMeridian';

/** Bronze "MERIDIAN BANK" lettering painted on a transparent canvas (plain gold bar without a DOM). */
function createSignMaterial(): THREE.Material {
  if (typeof document === 'undefined') return new THREE.MeshStandardMaterial({ color: PALETTE.meridianGold, roughness: 0.35, metalness: 1 });
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const g = canvas.getContext('2d');
  if (g) {
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = '#7d5a1c';
    g.strokeStyle = '#4a3410';
    g.lineWidth = 3;
    g.lineJoin = 'round';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = "600 84px Georgia, 'Times New Roman', serif";
    // Wide tracking, drawn letter by letter so it works in every browser.
    const text = 'MERIDIAN  BANK';
    const tracking = 14;
    let total = 0;
    for (const ch of text) total += g.measureText(ch).width + tracking;
    let x = (canvas.width - total) / 2;
    for (const ch of text) {
      const cw = g.measureText(ch).width;
      g.strokeText(ch, x + cw / 2, canvas.height / 2 + 4);
      g.fillText(ch, x + cw / 2, canvas.height / 2 + 4);
      x += cw + tracking;
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: texture, transparent: true, alphaTest: 0.35, roughness: 0.45, metalness: 0.15, color: 0xffffff });
}

/**
 * Meridian Bank emblem for a wall: a green disc in a gold ring crossed by a meridian arc, with
 * gold lettering below. Place it on the wall face at the wanted height (placement y), front on +Z.
 */
export default defineProp<BankEmblemParams>('bankEmblem', { size: 2.2, lettering: true }, (pb, p) => {
  const r = p.size / 2;
  pb.cylinder('meridianGreen', r, r, 0.08, 0, 0, 0.04, { rotX: Math.PI / 2, segments: 40 });
  pb.geometry('meridianGold', new THREE.TorusGeometry(r, r * 0.07, 10, 48), 0, 0, 0.07);
  pb.geometry('meridianGold', new THREE.TorusGeometry(r * 0.66, r * 0.035, 8, 40), 0, 0, 0.09);
  // The meridian: a narrow upright ellipse and the equator bar.
  const ellipse = new THREE.TorusGeometry(r * 0.66, r * 0.035, 8, 40);
  ellipse.scale(0.42, 1, 1);
  pb.geometry('meridianGold', ellipse, 0, 0, 0.09);
  pb.box('meridianGold', r * 1.32, r * 0.06, 0.03, 0, 0, 0.09);
  pb.box('meridianGold', r * 0.06, r * 1.32, 0.03, 0, 0, 0.09);
  if (p.lettering) {
    if (!pb.materials.has(SIGN_MATERIAL)) pb.materials.register(SIGN_MATERIAL, createSignMaterial, { transparent: false });
    const width = p.size * 2.6;
    pb.quad(SIGN_MATERIAL, width, width / 8, 0, -r - width / 16 - 0.25, 0.02, { castShadow: false });
  }
});
