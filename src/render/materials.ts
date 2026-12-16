import * as THREE from 'three';
import { Rng } from '../core/Rng';
import { materialDefinitions } from './materialDefs';

/**
 * Shared palette and material library.
 *
 * Level geometry is merged per material id, so everything that should batch together must use the
 * same id. Materials are created lazily, cached, and owned by the library (levels never dispose
 * them). Textures are procedural (2D canvas) - nothing is loaded from the network; without a DOM
 * (unit tests) materials are simply created untextured.
 */
export const PALETTE = {
  // Meridian Bank identity
  meridianGreen: 0x1c6b4f,
  meridianGreenDark: 0x12382d,
  meridianGold: 0xd4b064,
  // architecture
  marbleCream: 0xece2cc,
  marbleWarm: 0xf1e8d6,
  marbleFloorLight: 0xcfc2a8,
  marbleFloorDark: 0x4a4038,
  marbleDark: 0x2e2a27,
  plaster: 0xf2eadb,
  ceiling: 0xefe6d3,
  woodDark: 0x4b2d1b,
  woodMid: 0x714628,
  woodLight: 0xa97c50,
  brass: 0xc9a24a,
  bronzeDark: 0x35291f,
  steel: 0x8d949c,
  blackMetal: 0x1c1e21,
  rubber: 0x1a1a1c,
  glassTint: 0xcfe9ee,
  // furnishing
  leatherGreen: 0x2f4a3c,
  leatherBrown: 0x5b3a26,
  fabricCream: 0xd8ccb6,
  rugGreen: 0x1e4a3b,
  rugBurgundy: 0x6a2331,
  rugBorder: 0xb8975a,
  plantLeaf: 0x3d7a48,
  plantLeafDark: 0x2a5a36,
  terracotta: 0x9a5f3f,
  ceramicWhite: 0xf3f0e8,
  paper: 0xf5f2ea,
  rope: 0x7c1f2b,
  // light and screens
  lampWarm: 0xffd9a0,
  daylight: 0xfff1d6,
  sunWarm: 0xffe2b0,
  screenBlue: 0x9fd8ff,
  liftAmber: 0xffb347,
  // AR layer (only visible through the visor)
  arCyan: 0x39e6ff,
  arTeal: 0x1fd1b8,
  arGreen: 0x48e08a,
  arWarn: 0xffb020,
  arDanger: 0xff4d5e,
  // characters
  skinLight: 0xe8b796,
  skinTan: 0xc98f6a,
  skinDark: 0x8a5a3c,
  hairDark: 0x2a1c14,
  hairBrown: 0x5a3a22,
  hairBlond: 0xc9a45c,
  hairGrey: 0x8f8f8f,
  shirtBlue: 0x8fbfe8,
  tieNavy: 0x16223f,
  trousersCharcoal: 0x2f3238,
  shoeBlack: 0x18181a,
  /** Auditor suit: charcoal, so the figure reads against the cream lobby and the pale hero. */
  coverallGrey: 0x353a42,
  coverallDark: 0x1f2227,
  /** The one saturated accent on an Auditor (armband, hood stripe). */
  auditorBand: 0xff5a1f,
  maskWhite: 0xf2efe6,
} as const;
export type PaletteColor = keyof typeof PALETTE;

/**
 * Built-in material ids; any other string is accepted too. New materials come from
 * `src/level/materials/*.ts` (see materialDefs.ts) or MaterialLibrary.register().
 */
export type MaterialId =
  | 'marbleWall'
  | 'marbleColumn'
  | 'marbleFloor'
  | 'marbleDark'
  | 'plaster'
  | 'ceiling'
  | 'woodDark'
  | 'woodMid'
  | 'woodLight'
  | 'brass'
  | 'bronze'
  | 'steel'
  | 'blackMetal'
  | 'rubber'
  | 'glass'
  | 'glassWindow'
  | 'leatherGreen'
  | 'leatherBrown'
  | 'fabricCream'
  | 'rugGreen'
  | 'rugBurgundy'
  | 'rugBorder'
  | 'plantLeaf'
  | 'plantLeafDark'
  | 'terracotta'
  | 'ceramic'
  | 'paper'
  | 'rope'
  | 'meridianGreen'
  | 'meridianGold'
  | 'lampGlow'
  | 'screenGlow'
  | 'liftGlow'
  | 'daylightGlow'
  | 'lightShaft'
  | 'lightPool'
  | 'sunPatch'
  | 'outdoorGround'
  | (string & {});

export interface MaterialInfo {
  material: THREE.Material;
  /**
   * World metres covered by one texture repeat (0 = untextured). The level builder rewrites UVs
   * of merged boxes so the texel density is the same on every surface.
   */
  uvScale: number;
  /** Rendered in the transparent pass; merged separately and never casts shadows. */
  transparent: boolean;
  /** Emissive / additive helper surfaces that must neither cast nor receive shadows. */
  unlit: boolean;
}

export type TextureId = 'marble' | 'marbleWarm' | 'floorTiles' | 'wood' | 'woodMid' | 'radial' | 'shaft' | 'sky' | 'rug';

function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function shade(color: number, amount: number): string {
  const c = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl, THREE.SRGBColorSpace);
  c.setHSL(hsl.h, hsl.s, Math.min(1, Math.max(0, hsl.l + amount)), THREE.SRGBColorSpace);
  return `#${c.getHexString(THREE.SRGBColorSpace)}`;
}

function createCanvas(size: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

/** Draws `draw` nine times so that strokes crossing an edge wrap around: the result tiles. */
function tiled(ctx: CanvasRenderingContext2D, size: number, draw: () => void): void {
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      ctx.save();
      ctx.translate(ox * size, oy * size);
      draw();
      ctx.restore();
    }
  }
}

function paintMarble(ctx: CanvasRenderingContext2D, size: number, base: number, rng: Rng, veinStrength: number): void {
  ctx.fillStyle = hex(base);
  ctx.fillRect(0, 0, size, size);
  // Cloudy tone variation.
  for (let i = 0; i < 26; i++) {
    const x = rng.range(0, size);
    const y = rng.range(0, size);
    const r = rng.range(size * 0.12, size * 0.38);
    const tone = rng.chance(0.5) ? shade(base, 0.035) : shade(base, -0.045);
    tiled(ctx, size, () => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, tone);
      // Fade to the same colour at zero alpha: fading to transparent black leaves dark rings.
      g.addColorStop(1, `${tone}00`);
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    });
  }
  ctx.globalAlpha = 1;
  // Veins: wandering strokes, each with a fainter companion.
  ctx.lineCap = 'round';
  for (let v = 0; v < 9; v++) {
    let x = rng.range(0, size);
    let y = rng.range(0, size);
    let angle = rng.range(0, Math.PI * 2);
    const pts: Array<[number, number]> = [[x, y]];
    const segs = rng.int(10, 22);
    for (let s = 0; s < segs; s++) {
      angle += rng.range(-0.55, 0.55);
      const len = rng.range(size * 0.03, size * 0.09);
      x += Math.cos(angle) * len;
      y += Math.sin(angle) * len;
      pts.push([x, y]);
    }
    const dark = rng.chance(0.65);
    const color = dark ? shade(base, -0.3) : shade(base, 0.08);
    const width = rng.range(0.6, 2.2) * (size / 512);
    const alpha = rng.range(0.1, 0.32) * veinStrength;
    tiled(ctx, size, () => {
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = width;
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.stroke();
      ctx.globalAlpha = alpha * 0.4;
      ctx.lineWidth = width * 4;
      ctx.stroke();
    });
  }
  ctx.globalAlpha = 1;
}

function paintWood(ctx: CanvasRenderingContext2D, size: number, base: number, rng: Rng): void {
  ctx.fillStyle = hex(base);
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 150; i++) {
    const x = rng.range(0, size);
    const w = rng.range(0.6, 3.2) * (size / 256);
    const tone = rng.chance(0.55) ? shade(base, -rng.range(0.03, 0.1)) : shade(base, rng.range(0.02, 0.07));
    const wobble = rng.range(1, 5) * (size / 256);
    const phase = rng.range(0, Math.PI * 2);
    const alpha = rng.range(0.25, 0.6);
    tiled(ctx, size, () => {
      ctx.strokeStyle = tone;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = w;
      ctx.beginPath();
      for (let y = 0; y <= size; y += size / 16) {
        const px = x + Math.sin((y / size) * Math.PI * 2 + phase) * wobble;
        if (y === 0) ctx.moveTo(px, y);
        else ctx.lineTo(px, y);
      }
      ctx.stroke();
    });
  }
  ctx.globalAlpha = 1;
}

function buildTexture(id: TextureId): THREE.Texture | null {
  const rng = new Rng(`texture:${id}`);
  let size = 512;
  if (id === 'radial' || id === 'shaft' || id === 'sky') size = 128;
  if (id === 'wood' || id === 'woodMid' || id === 'rug') size = 256;
  const canvas = createCanvas(size);
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return null;

  switch (id) {
    case 'marble':
      paintMarble(ctx, size, PALETTE.marbleCream, rng, 0.8);
      // Faint panel seams: one texture repeat is one wall panel.
      ctx.strokeStyle = shade(PALETTE.marbleCream, -0.22);
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 2;
      ctx.strokeRect(0, 0, size, size);
      ctx.globalAlpha = 1;
      break;
    case 'marbleWarm':
      paintMarble(ctx, size, PALETTE.marbleWarm, rng, 1);
      break;
    case 'floorTiles': {
      // 2 x 2 large light tiles per repeat with small dark cabochons at the tile corners.
      paintMarble(ctx, size, PALETTE.marbleFloorLight, rng, 0.9);
      const half = size / 2;
      ctx.fillStyle = shade(PALETTE.marbleFloorLight, -0.07);
      ctx.globalAlpha = 0.5;
      ctx.fillRect(0, 0, half, half);
      ctx.fillRect(half, half, half, half);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = shade(PALETTE.marbleFloorLight, -0.3);
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.7;
      for (const p of [0, half, size]) {
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, size);
        ctx.moveTo(0, p);
        ctx.lineTo(size, p);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = hex(PALETTE.marbleFloorDark);
      const k = size * 0.085;
      for (const cx of [0, half, size]) {
        for (const cy of [0, half, size]) {
          ctx.beginPath();
          ctx.moveTo(cx, cy - k);
          ctx.lineTo(cx + k, cy);
          ctx.lineTo(cx, cy + k);
          ctx.lineTo(cx - k, cy);
          ctx.closePath();
          ctx.fill();
        }
      }
      break;
    }
    case 'wood':
      paintWood(ctx, size, PALETTE.woodDark, rng);
      break;
    case 'woodMid':
      paintWood(ctx, size, PALETTE.woodMid, rng);
      break;
    case 'rug': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      // Subtle woven pattern, tinted by the material colour.
      ctx.fillStyle = 'rgba(0,0,0,0.10)';
      const cell = size / 16;
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          if ((x + y) % 2 === 0) ctx.fillRect(x * cell, y * cell, cell, cell);
        }
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const c = (i + 0.5) * (size / 4);
        ctx.beginPath();
        ctx.moveTo(c, c - cell * 1.5);
        ctx.lineTo(c + cell * 1.5, c);
        ctx.lineTo(c, c + cell * 1.5);
        ctx.lineTo(c - cell * 1.5, c);
        ctx.closePath();
        ctx.stroke();
      }
      break;
    }
    case 'radial': {
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      break;
    }
    case 'shaft': {
      // Bright at the window (top), fading towards the floor, soft at the sides.
      const g = ctx.createLinearGradient(0, 0, 0, size);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = 'destination-in';
      const h = ctx.createLinearGradient(0, 0, size, 0);
      h.addColorStop(0, 'rgba(255,255,255,0)');
      h.addColorStop(0.25, 'rgba(255,255,255,1)');
      h.addColorStop(0.75, 'rgba(255,255,255,1)');
      h.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = h;
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = 'source-over';
      break;
    }
    case 'sky': {
      const g = ctx.createLinearGradient(0, 0, 0, size);
      g.addColorStop(0, '#bcdcf5');
      g.addColorStop(0.55, '#fdf1d8');
      g.addColorStop(0.78, '#f6e3c0');
      g.addColorStop(1, '#cdbf9f');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      break;
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const repeats = id !== 'radial' && id !== 'shaft' && id !== 'sky';
  texture.wrapS = repeats ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  texture.wrapT = repeats ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  texture.name = `ft:${id}`;
  return texture;
}

export class MaterialLibrary {
  private readonly infos = new Map<string, MaterialInfo>();
  private readonly factories = new Map<string, () => MaterialInfo>();
  private readonly textures = new Map<TextureId, THREE.Texture | null>();

  constructor() {
    this.registerBuiltIns();
    // Content materials (src/level/materials/*.ts); an id that matches a built-in replaces it.
    for (const def of materialDefinitions().all()) {
      this.register(def.id, () => def.create(this), { uvScale: def.uvScale, transparent: def.transparent, unlit: def.unlit });
    }
  }

  /** Registers a custom material; the factory runs on first use. */
  register(id: string, factory: () => THREE.Material, options: Partial<Omit<MaterialInfo, 'material'>> = {}): void {
    this.factories.set(id, () => {
      const material = factory();
      return {
        material,
        uvScale: options.uvScale ?? 0,
        transparent: options.transparent ?? material.transparent,
        unlit: options.unlit ?? false,
      };
    });
    const old = this.infos.get(id);
    if (old) {
      old.material.dispose();
      this.infos.delete(id);
    }
  }

  has(id: string): boolean {
    return this.factories.has(id);
  }

  /** The shared material for an id. Unknown ids fall back to plaster with a warning. */
  get(id: MaterialId): THREE.Material {
    return this.info(id).material;
  }

  info(id: MaterialId): MaterialInfo {
    let info = this.infos.get(id);
    if (!info) {
      let factory = this.factories.get(id);
      if (!factory) {
        console.warn(`[Materials] unknown material "${id}", using plaster`);
        factory = this.factories.get('plaster') as () => MaterialInfo;
      }
      info = factory();
      info.material.name = id;
      this.infos.set(id, info);
    }
    return info;
  }

  /** True when the material was created by this library (levels must not dispose those). */
  owns(material: THREE.Material): boolean {
    for (const info of this.infos.values()) if (info.material === material) return true;
    return false;
  }

  /** Scales the environment-map contribution of every lit material (quality presets). */
  setEnvMapIntensity(intensity: number): void {
    for (const info of this.infos.values()) {
      const m = info.material as THREE.MeshStandardMaterial;
      if (m.isMeshStandardMaterial) m.envMapIntensity = intensity;
    }
  }

  dispose(): void {
    for (const info of this.infos.values()) info.material.dispose();
    this.infos.clear();
    for (const t of this.textures.values()) t?.dispose();
    this.textures.clear();
  }

  /** A shared procedural texture (null without a DOM). Owned by the library; do not dispose it. */
  texture(id: TextureId): THREE.Texture | null {
    if (!this.textures.has(id)) this.textures.set(id, buildTexture(id));
    return this.textures.get(id) ?? null;
  }

  private std(
    id: string,
    params: THREE.MeshStandardMaterialParameters,
    options: { texture?: TextureId; uvScale?: number; transparent?: boolean; unlit?: boolean } = {},
  ): void {
    this.factories.set(id, () => {
      const map = options.texture ? this.texture(options.texture) : null;
      const material = new THREE.MeshStandardMaterial(params);
      if (map) {
        material.map = map;
        // The texture carries the colour; keep the tint neutral unless the texture is a white pattern.
        if (options.texture !== 'rug') material.color.set(0xffffff);
      }
      return {
        material,
        uvScale: map ? (options.uvScale ?? 2) : 0,
        transparent: options.transparent ?? false,
        unlit: options.unlit ?? false,
      };
    });
  }

  private glow(id: string, color: number, intensity: number): void {
    this.factories.set(id, () => ({
      material: new THREE.MeshStandardMaterial({
        color: 0x000000,
        emissive: color,
        emissiveIntensity: intensity,
        roughness: 1,
        metalness: 0,
      }),
      uvScale: 0,
      transparent: false,
      unlit: true,
    }));
  }

  private additive(id: string, color: number, opacity: number, texture: TextureId): void {
    this.factories.set(id, () => ({
      material: new THREE.MeshBasicMaterial({
        color,
        map: this.texture(texture),
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: true,
      }),
      uvScale: 0,
      transparent: true,
      unlit: true,
    }));
  }

  private registerBuiltIns(): void {
    const P = PALETTE;
    this.std('marbleWall', { color: P.marbleCream, roughness: 0.42, metalness: 0 }, { texture: 'marble', uvScale: 2.4 });
    this.std('marbleColumn', { color: P.marbleWarm, roughness: 0.34, metalness: 0 }, { texture: 'marbleWarm', uvScale: 1.6 });
    // Polished, but not a mirror: at roughness 0.2 the sun glint by the windows burnt the tile pattern out.
    this.std('marbleFloor', { color: P.marbleFloorLight, roughness: 0.32, metalness: 0 }, { texture: 'floorTiles', uvScale: 3 });
    this.std('marbleDark', { color: P.marbleDark, roughness: 0.28, metalness: 0 });
    this.std('plaster', { color: P.plaster, roughness: 0.92, metalness: 0 });
    this.std('ceiling', { color: P.ceiling, roughness: 0.95, metalness: 0 });
    this.std('woodDark', { color: P.woodDark, roughness: 0.48, metalness: 0 }, { texture: 'wood', uvScale: 1.2 });
    this.std('woodMid', { color: P.woodMid, roughness: 0.55, metalness: 0 }, { texture: 'woodMid', uvScale: 1.2 });
    this.std('woodLight', { color: P.woodLight, roughness: 0.6, metalness: 0 });
    this.std('brass', { color: P.brass, roughness: 0.3, metalness: 1 });
    this.std('bronze', { color: P.bronzeDark, roughness: 0.45, metalness: 0.75 });
    this.std('steel', { color: P.steel, roughness: 0.35, metalness: 0.9 });
    this.std('blackMetal', { color: P.blackMetal, roughness: 0.5, metalness: 0.6 });
    this.std('rubber', { color: P.rubber, roughness: 0.9, metalness: 0 });
    this.std(
      'glass',
      { color: P.glassTint, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide },
      { transparent: true },
    );
    this.std(
      'glassWindow',
      { color: 0xffffff, roughness: 0.1, metalness: 0, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide },
      { transparent: true },
    );
    this.std('leatherGreen', { color: P.leatherGreen, roughness: 0.55, metalness: 0 });
    this.std('leatherBrown', { color: P.leatherBrown, roughness: 0.55, metalness: 0 });
    this.std('fabricCream', { color: P.fabricCream, roughness: 0.95, metalness: 0 });
    this.std('rugGreen', { color: P.rugGreen, roughness: 1, metalness: 0 }, { texture: 'rug', uvScale: 1.6 });
    this.std('rugBurgundy', { color: P.rugBurgundy, roughness: 1, metalness: 0 }, { texture: 'rug', uvScale: 1.6 });
    this.std('rugBorder', { color: P.rugBorder, roughness: 0.95, metalness: 0 });
    this.std('plantLeaf', { color: P.plantLeaf, roughness: 0.7, metalness: 0, side: THREE.DoubleSide });
    this.std('plantLeafDark', { color: P.plantLeafDark, roughness: 0.7, metalness: 0, side: THREE.DoubleSide });
    this.std('terracotta', { color: P.terracotta, roughness: 0.85, metalness: 0 });
    this.std('ceramic', { color: P.ceramicWhite, roughness: 0.25, metalness: 0 });
    this.std('paper', { color: P.paper, roughness: 0.9, metalness: 0 });
    this.std('rope', { color: P.rope, roughness: 0.85, metalness: 0 });
    this.std('meridianGreen', { color: P.meridianGreen, roughness: 0.5, metalness: 0.1 });
    this.std('meridianGold', { color: P.meridianGold, roughness: 0.32, metalness: 1 });
    this.std('outdoorGround', { color: 0xb9b2a4, roughness: 0.95, metalness: 0 });
    this.glow('lampGlow', P.lampWarm, 2.4);
    this.glow('screenGlow', P.screenBlue, 1.1);
    this.glow('liftGlow', P.liftAmber, 2.0);
    this.factories.set('daylightGlow', () => ({
      material: new THREE.MeshBasicMaterial({ color: 0xffffff, map: this.texture('sky'), fog: false, toneMapped: false }),
      uvScale: 0,
      transparent: false,
      unlit: true,
    }));
    this.additive('lightShaft', P.daylight, 0.03, 'shaft');
    // Kept low: an additive pool over cream marble clips to white long before it looks bright.
    this.additive('lightPool', P.lampWarm, 0.13, 'radial');
    this.additive('sunPatch', P.sunWarm, 0.06, 'radial');
  }
}
