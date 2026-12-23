import { cellsOf, cozyAt, GRID_H, GRID_W, item, reserved, seesBoard } from '../game/build';
import type { Entry } from '../game/shift';
import type { PlacedItem } from '../game/types';

const SKIN = ['#f1d2b4', '#e2b48e', '#c99470', '#a8775a'];
const COATS = ['#3d6a8f', '#c8643b', '#5f8f6e', '#7a6aa8', '#b0736a', '#2f4f4f', '#a8506e', '#8a7f6a'];

export interface HallOpts {
  build?: boolean;
  preview?: { id: string; x: number; y: number; ok: boolean } | null;
  showCozy?: boolean;
  /** cells where the selected item may go (marked with a dot) */
  allowed?: ((x: number, y: number) => boolean) | null;
  boardText?: string;
  /** who comes to the window next: gets the ticket over the head */
  next?: Entry | null;
  lampFixed: boolean;
  t: number;
  visor?: boolean;
}

/** Top-down view of the branch hall with a slight "doll house" depth. */
export class Hall {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private tile = 24;
  private ox = 0;
  private oy = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'hall';
    const c = this.canvas.getContext('2d');
    if (!c) throw new Error('no 2d context');
    this.ctx = c;
  }

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const wallTop = 1.6;
    const wallBottom = 0.7;
    this.tile = Math.min(r.width / (GRID_W + 0.6), r.height / (GRID_H + wallTop + wallBottom));
    this.ox = (r.width - this.tile * GRID_W) / 2;
    this.oy = (r.height - this.tile * (GRID_H + wallTop + wallBottom)) / 2 + this.tile * wallTop;
  }

  cellAt(clientX: number, clientY: number): { x: number; y: number } | null {
    const r = this.canvas.getBoundingClientRect();
    const x = Math.floor((clientX - r.left - this.ox) / this.tile);
    const y = Math.floor((clientY - r.top - this.oy) / this.tile);
    if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return null;
    return { x, y };
  }

  draw(layout: PlacedItem[], entries: Entry[], o: HallOpts): void {
    const c = this.ctx;
    const T = this.tile;
    const r = this.canvas.getBoundingClientRect();
    c.clearRect(0, 0, r.width, r.height);
    const painted = layout.some((p) => p.id === 'paint');
    // back wall
    c.fillStyle = painted ? '#e9d6b8' : '#d9cdb8';
    c.fillRect(this.ox - T * 0.3, this.oy - T * 1.6, T * (GRID_W + 0.6), T * 1.6);
    c.fillStyle = '#00000010';
    for (let i = 0; i < GRID_W; i += 2) c.fillRect(this.ox + i * T, this.oy - T * 1.6, T, T * 1.6);
    // counter and window
    c.fillStyle = '#7a5a3a';
    c.fillRect(this.ox + 3.5 * T, this.oy - T * 0.55, T * 6, T * 0.55);
    c.fillStyle = '#a9d3cf';
    c.fillRect(this.ox + 5.6 * T, this.oy - T * 1.35, T * 1.8, T * 0.8);
    c.fillStyle = '#2a2622';
    c.font = `600 ${Math.round(T * 0.32)}px Onest Variable, system-ui, sans-serif`;
    c.textAlign = 'center';
    c.fillText('К', this.ox + 6.5 * T, this.oy - T * 0.8);
    // hero behind the window
    this.person(this.ox + 6.5 * T, this.oy - T * 0.95, T * 0.8, '#1f6f6a', SKIN[1] ?? '#e2b48e', false);
    // closed windows О and Кр
    c.fillStyle = '#b7aa95';
    c.fillRect(this.ox + 3.8 * T, this.oy - T * 1.35, T * 1.4, T * 0.8);
    c.fillRect(this.ox + 7.8 * T, this.oy - T * 1.35, T * 1.4, T * 0.8);
    c.fillStyle = '#6d6252';
    c.font = `500 ${Math.round(T * 0.26)}px Onest Variable, system-ui, sans-serif`;
    c.fillText('О', this.ox + 4.5 * T, this.oy - T * 0.85);
    c.fillText('Кр', this.ox + 8.5 * T, this.oy - T * 0.85);
    // board
    c.fillStyle = '#23302f';
    c.fillRect(this.ox + 5.3 * T, this.oy - T * 1.58, T * 2.4, T * 0.22 + T * 0.02);
    c.fillStyle = '#ffcf6e';
    c.font = `700 ${Math.round(T * 0.2)}px Onest Variable, system-ui, sans-serif`;
    c.fillText(o.boardText ?? '— — —', this.ox + 6.5 * T, this.oy - T * 1.41);

    // floor
    for (let y = 0; y < GRID_H; y++)
      for (let x = 0; x < GRID_W; x++) {
        c.fillStyle = (x + y) % 2 ? '#efe3cf' : '#e8dbc4';
        c.fillRect(this.ox + x * T, this.oy + y * T, T, T);
        if (o.build) {
          if (reserved(x, y)) {
            c.fillStyle = '#1f6f6a14';
            c.fillRect(this.ox + x * T, this.oy + y * T, T, T);
          }
          if (o.showCozy) {
            const z = cozyAt(layout, x, y);
            if (z > 0) {
              c.fillStyle = `rgba(226,169,59,${0.12 * z})`;
              c.fillRect(this.ox + x * T, this.oy + y * T, T, T);
            }
          }
        }
      }
    // entrance mat
    c.fillStyle = '#c8643b55';
    c.fillRect(this.ox + 5 * T, this.oy + GRID_H * T, T * 2, T * 0.6);
    // side and bottom walls
    c.fillStyle = '#cbbda5';
    c.fillRect(this.ox - T * 0.3, this.oy, T * 0.3, GRID_H * T + T * 0.6);
    c.fillRect(this.ox + GRID_W * T, this.oy, T * 0.3, GRID_H * T + T * 0.6);
    c.fillRect(this.ox, this.oy + GRID_H * T, T * 5, T * 0.6);
    c.fillRect(this.ox + 7 * T, this.oy + GRID_H * T, T * 5, T * 0.6);

    if (o.build) {
      c.strokeStyle = '#00000014';
      c.lineWidth = 1;
      for (let x = 0; x <= GRID_W; x++) {
        c.beginPath();
        c.moveTo(this.ox + x * T, this.oy);
        c.lineTo(this.ox + x * T, this.oy + GRID_H * T);
        c.stroke();
      }
      for (let y = 0; y <= GRID_H; y++) {
        c.beginPath();
        c.moveTo(this.ox, this.oy + y * T);
        c.lineTo(this.ox + GRID_W * T, this.oy + y * T);
        c.stroke();
      }
    }

    if (o.allowed) {
      c.fillStyle = '#1f8f5a';
      for (let y = 0; y < GRID_H; y++)
        for (let x = 0; x < GRID_W; x++) {
          if (!o.allowed(x, y)) continue;
          c.beginPath();
          c.arc(this.ox + (x + 0.5) * T, this.oy + (y + 0.5) * T, Math.max(2, T * 0.1), 0, Math.PI * 2);
          c.fill();
        }
    }

    // items
    for (const p of layout) this.drawItem(p, o.build === true, false);
    if (o.preview) {
      const it = item(o.preview.id);
      if (it.w > 0) {
        c.globalAlpha = 0.55;
        this.drawItem({ id: o.preview.id, x: o.preview.x, y: o.preview.y, boughtDay: 0 }, true, true);
        c.globalAlpha = 1;
        c.strokeStyle = o.preview.ok ? '#1f8f5a' : '#c0392b';
        c.lineWidth = 2;
        c.strokeRect(this.ox + o.preview.x * T + 1, this.oy + o.preview.y * T + 1, it.w * T - 2, it.h * T - 2);
      }
    }

    // people (sorted by y for depth)
    const list = entries.filter((e) => e.state !== 'gone').sort((a, b) => a.y - b.y);
    for (const e of list) {
      const px = this.ox + e.x * T;
      const py = this.oy + e.y * T;
      const f = e.client.person.face;
      const coat = COATS[parseInt(e.client.id.replace(/\D/g, '').slice(-2) || '0', 10) % COATS.length] ?? '#3d6a8f';
      this.person(px, py - (e.seated ? T * 0.05 : T * 0.12), T * (e.seated ? 0.62 : 0.7), coat, SKIN[f.skin] ?? '#e2b48e', f.female);
      if (e.state === 'waiting' || e.state === 'walking') {
        const k = Math.max(0, e.patienceLeft / e.client.patience);
        const col = k > 0.5 ? '#3c9a63' : k > 0.2 ? '#e2a93b' : '#c0392b';
        // the whole ring stays visible under the arc: a short arc then reads as "little is left"
        c.lineWidth = Math.max(2, T * 0.09);
        c.strokeStyle = '#ffffffcc';
        c.beginPath();
        c.arc(px, py - T * 0.45, T * 0.2, 0, Math.PI * 2);
        c.stroke();
        c.strokeStyle = col;
        c.beginPath();
        c.arc(px, py - T * 0.45, T * 0.2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k);
        c.stroke();
        if (e.client.priority) {
          c.fillStyle = '#1f6f6a';
          c.beginPath();
          c.arc(px + T * 0.3, py - T * 0.55, T * 0.08, 0, Math.PI * 2);
          c.fill();
        }
      }
      if (e.angry && e.state === 'leaving') {
        c.fillStyle = '#c0392b';
        c.font = `800 ${Math.round(T * 0.4)}px system-ui`;
        c.fillText('!', px, py - T * 0.55);
      }
    }

    if (o.next) this.ticketOver(o.next, r.width);

    // gloomy corner under the broken lamp (flickers)
    if (!o.lampFixed) {
      const flick = 0.25 + 0.12 * Math.max(0, Math.sin(o.t * 9) * Math.sin(o.t * 2.3));
      const g = c.createRadialGradient(this.ox + 11 * T, this.oy + 7.5 * T, T * 0.5, this.ox + 11 * T, this.oy + 7.5 * T, T * 5);
      g.addColorStop(0, `rgba(20,16,12,${flick + 0.15})`);
      g.addColorStop(1, 'rgba(20,16,12,0)');
      c.fillStyle = g;
      c.fillRect(this.ox + 6 * T, this.oy + 2 * T, T * 6, T * 6.6);
    }
  }

  /** The number of the client who is called next, readable on a small phone too. */
  private ticketOver(e: Entry, width: number): void {
    const c = this.ctx;
    const T = this.tile;
    c.save();
    const size = Math.max(11, Math.round(T * 0.34));
    c.font = `700 ${size}px system-ui`;
    const w = c.measureText(e.client.ticket).width + size * 0.8;
    const hgt = size * 1.45;
    const x = Math.max(2, Math.min(width - w - 2, this.ox + e.x * T - w / 2));
    const y = Math.max(2, this.oy + e.y * T - T * 0.72 - hgt);
    c.fillStyle = '#1f6f6a';
    c.beginPath();
    c.moveTo(x + 5, y);
    c.arcTo(x + w, y, x + w, y + hgt, 5);
    c.arcTo(x + w, y + hgt, x, y + hgt, 5);
    c.arcTo(x, y + hgt, x, y, 5);
    c.arcTo(x, y, x + w, y, 5);
    c.fill();
    c.fillStyle = '#ffffff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(e.client.ticket, x + w / 2, y + hgt / 2 + 0.5);
    c.restore();
  }

  private person(x: number, y: number, s: number, coat: string, skin: string, female: boolean): void {
    const c = this.ctx;
    c.fillStyle = '#00000022';
    c.beginPath();
    c.ellipse(x, y + s * 0.42, s * 0.34, s * 0.12, 0, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = coat;
    c.beginPath();
    c.ellipse(x, y + s * 0.14, s * 0.3, s * 0.3, 0, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = skin;
    c.beginPath();
    c.arc(x, y - s * 0.2, s * 0.2, 0, Math.PI * 2);
    c.fill();
    if (female) {
      c.fillStyle = '#2a2622aa';
      c.beginPath();
      c.arc(x, y - s * 0.26, s * 0.2, Math.PI, 0);
      c.fill();
    }
  }

  private drawItem(p: PlacedItem, build: boolean, ghost: boolean): void {
    const it = item(p.id);
    if (it.w === 0) return;
    const c = this.ctx;
    const T = this.tile;
    const x = this.ox + p.x * T;
    const y = this.oy + p.y * T;
    const w = it.w * T;
    const hh = it.h * T;
    c.fillStyle = '#00000018';
    c.fillRect(x + T * 0.1, y + T * 0.18, w - T * 0.12, hh - T * 0.12);
    switch (it.kind) {
      case 'chair':
      case 'bench': {
        c.fillStyle = '#9b6b43';
        c.fillRect(x + T * 0.12, y + T * 0.2, w - T * 0.24, hh - T * 0.3);
        c.fillStyle = '#7a5232';
        c.fillRect(x + T * 0.12, y + T * 0.08, w - T * 0.24, T * 0.16);
        if (build && !ghost) {
          for (const [cx, cy] of cellsOf(p))
            if (!seesBoard(cx, cy)) {
              c.fillStyle = '#c0392b';
              c.font = `700 ${Math.round(T * 0.3)}px system-ui`;
              c.textAlign = 'center';
              c.fillText('×', this.ox + (cx + 0.5) * T, this.oy + (cy + 0.62) * T);
            }
        }
        break;
      }
      case 'decor': {
        if (p.id === 'carpet') {
          c.fillStyle = '#b5443a';
          c.fillRect(x + T * 0.06, y + T * 0.12, w - T * 0.12, hh - T * 0.24);
          c.strokeStyle = '#e2a93b';
          c.lineWidth = 2;
          c.strokeRect(x + T * 0.16, y + T * 0.22, w - T * 0.32, hh - T * 0.44);
        } else if (p.id === 'panel') {
          c.fillStyle = '#f3ead8';
          c.fillRect(x + T * 0.15, y + T * 0.1, w - T * 0.3, hh - T * 0.2);
          c.strokeStyle = '#1f6f6a';
          c.lineWidth = 2;
          c.beginPath();
          c.arc(x + w / 2, y + hh / 2, T * 0.22, 0, Math.PI * 2);
          c.stroke();
          c.fillStyle = '#c8643b';
          c.beginPath();
          c.arc(x + w / 2, y + hh / 2, T * 0.09, 0, Math.PI * 2);
          c.fill();
        } else {
          c.fillStyle = '#a0623f';
          c.fillRect(x + T * 0.32, y + T * 0.55, T * 0.36, T * 0.35);
          c.fillStyle = p.id === 'lemon' ? '#4f8f4a' : '#5f9f5a';
          c.beginPath();
          c.arc(x + T * 0.5, y + T * 0.4, T * (p.id === 'lemon' ? 0.38 : 0.28), 0, Math.PI * 2);
          c.fill();
          if (p.id === 'lemon') {
            c.fillStyle = '#f2d04b';
            for (const [dx, dy] of [
              [0.35, 0.3],
              [0.62, 0.42],
              [0.45, 0.55],
            ] as const) {
              c.beginPath();
              c.arc(x + dx * T, y + dy * T, T * 0.06, 0, Math.PI * 2);
              c.fill();
            }
          }
        }
        break;
      }
      case 'cooler':
        c.fillStyle = '#e8eef0';
        c.fillRect(x + T * 0.25, y + T * 0.2, T * 0.5, T * 0.7);
        c.fillStyle = '#6fb6d9';
        c.beginPath();
        c.arc(x + T * 0.5, y + T * 0.28, T * 0.2, 0, Math.PI * 2);
        c.fill();
        break;
      case 'desk':
        c.fillStyle = '#8a6a4a';
        c.fillRect(x + T * 0.08, y + T * 0.2, w - T * 0.16, hh - T * 0.35);
        c.fillStyle = '#fff';
        c.fillRect(x + T * 0.25, y + T * 0.3, T * 0.22, T * 0.28);
        c.fillRect(x + T * 0.52, y + T * 0.34, T * 0.22, T * 0.28);
        break;
      default:
        break;
    }
  }
}
