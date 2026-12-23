import type { PlacedItem } from './types';

export const GRID_W = 12;
export const GRID_H = 8;
/** Teller window is on the top wall above these columns; the board hangs above it. */
export const WINDOW_X = 6;
export const BOARD = { x: 6, y: -0.5 };
export const ENTRANCE_X = [5, 6];

export type ItemKind = 'chair' | 'bench' | 'decor' | 'lamp' | 'cooler' | 'desk' | 'paint';

export interface CatalogItem {
  id: string;
  name: string;
  price: number; // sum
  kind: ItemKind;
  cozy: number;
  radius: number;
  w: number;
  h: number;
  seats: number;
  fromDay: number;
  once?: boolean;
  note: string;
}

export const CATALOG: CatalogItem[] = [
  { id: 'lamp', name: 'Ремонт лампы', price: 200000, kind: 'lamp', cozy: 1, radius: 3, w: 0, h: 0, seats: 0, fromDay: 1, once: true, note: 'убирает мрачный угол' },
  { id: 'plant', name: 'Растение в кадке', price: 150000, kind: 'decor', cozy: 1, radius: 2, w: 1, h: 1, seats: 0, fromDay: 1, note: 'уют рядом' },
  { id: 'lemon', name: 'Лимонное дерево', price: 400000, kind: 'decor', cozy: 2, radius: 2, w: 1, h: 1, seats: 0, fromDay: 1, note: 'двойной уют рядом' },
  { id: 'chair', name: 'Стул', price: 250000, kind: 'chair', cozy: 0, radius: 0, w: 1, h: 1, seats: 1, fromDay: 1, note: 'сидя ждут вдвое дольше' },
  { id: 'bench', name: 'Скамья на троих', price: 600000, kind: 'bench', cozy: 0, radius: 0, w: 3, h: 1, seats: 3, fromDay: 1, note: 'три места' },
  { id: 'cooler', name: 'Кулер с водой', price: 900000, kind: 'cooler', cozy: 2, radius: 3, w: 1, h: 1, seats: 0, fromDay: 1, note: 'двойной уют, до 3 клеток' },
  { id: 'panel', name: 'Панно с узором', price: 600000, kind: 'decor', cozy: 2, radius: 2, w: 1, h: 1, seats: 0, fromDay: 1, note: 'двойной уют рядом' },
  { id: 'carpet', name: 'Ковёр', price: 600000, kind: 'decor', cozy: 2, radius: 2, w: 2, h: 1, seats: 0, fromDay: 1, note: 'двойной уют рядом' },
  { id: 'desk', name: 'Стол с бланками', price: 300000, kind: 'desk', cozy: 0, radius: 0, w: 1, h: 1, seats: 0, fromDay: 99, note: 'коммунальные быстрее' }, // not sold until it really makes utility payments faster
  { id: 'paint', name: 'Покраска стен', price: 1200000, kind: 'paint', cozy: 1, radius: 99, w: 0, h: 0, seats: 0, fromDay: 1, once: true, note: 'уют во всём зале' },
];

export function item(id: string): CatalogItem {
  const it = CATALOG.find((c) => c.id === id);
  if (!it) throw new Error(`unknown item ${id}`);
  return it;
}

/** Start: three old chairs, dim lamp. */
export function startLayout(): PlacedItem[] {
  return [
    { id: 'chair', x: 1, y: 3, boughtDay: 0 },
    { id: 'chair', x: 1, y: 4, boughtDay: 0 },
    { id: 'chair', x: 10, y: 6, boughtDay: 0 },
  ];
}

/** Cells that must stay free: the 2-wide path from the entrance to the window and the client spot. */
export function reserved(x: number, y: number): boolean {
  return ENTRANCE_X.includes(x) && y >= 0;
}

export function cellsOf(p: PlacedItem): [number, number][] {
  const it = item(p.id);
  const out: [number, number][] = [];
  for (let dx = 0; dx < it.w; dx++) for (let dy = 0; dy < it.h; dy++) out.push([p.x + dx, p.y + dy]);
  return out;
}

export function canPlace(layout: PlacedItem[], id: string, x: number, y: number): { ok: boolean; why?: string } {
  const it = item(id);
  if (it.w === 0) {
    if (it.once && layout.some((p) => p.id === id)) return { ok: false, why: 'Уже сделано' };
    return { ok: true };
  }
  for (let dx = 0; dx < it.w; dx++)
    for (let dy = 0; dy < it.h; dy++) {
      const cx = x + dx;
      const cy = y + dy;
      if (cx < 0 || cy < 0 || cx >= GRID_W || cy >= GRID_H) return { ok: false, why: 'Здесь стена' };
      if (reserved(cx, cy)) return { ok: false, why: 'Проход к окну должен быть свободен' };
      if (layout.some((p) => cellsOf(p).some(([px, py]) => px === cx && py === cy))) return { ok: false, why: 'Клетка занята' };
      if (it.seats && !seesBoard(cx, cy)) return { ok: false, why: 'Отсюда не видно табло: сюда не сядут' };
    }
  return { ok: true };
}

/** Board visibility (rule З3): a seat sees the board within 6.5 cells. */
export function seesBoard(x: number, y: number): boolean {
  return Math.hypot(x + 0.5 - BOARD.x, y + 0.5 - BOARD.y) <= 6.5;
}

export interface Seat {
  x: number;
  y: number;
  visible: boolean;
}

export function seats(layout: PlacedItem[]): Seat[] {
  const out: Seat[] = [];
  for (const p of layout) {
    const it = item(p.id);
    if (!it.seats) continue;
    for (const [x, y] of cellsOf(p)) out.push({ x, y, visible: seesBoard(x, y) });
  }
  return out;
}

/** Cozy value of a cell, 0..5 (section 11.4): same decor nearby works at half strength. */
export function cozyAt(layout: PlacedItem[], x: number, y: number): number {
  let c = 0;
  const seen = new Map<string, number>();
  const lampFixed = layout.some((p) => p.id === 'lamp');
  for (const p of layout) {
    const it = item(p.id);
    if (!it.cozy) continue;
    if (it.id === 'paint') {
      c += it.cozy;
      continue;
    }
    if (it.id === 'lamp') continue;
    const cx = p.x + it.w / 2;
    const cy = p.y + it.h / 2;
    if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > it.radius + 0.01) continue;
    const n = seen.get(it.id) ?? 0;
    seen.set(it.id, n + 1);
    c += n === 0 ? it.cozy : it.cozy / 2;
  }
  // the dim corner by the broken lamp is gloomy until it is fixed
  if (!lampFixed && x >= 8 && y >= 4) c -= 1;
  return Math.max(0, Math.min(5, c));
}

/** Patience decay multiplier for someone waiting at (x,y). */
export function decayAt(layout: PlacedItem[], x: number, y: number, seated: boolean, terminal: boolean): number {
  let k = 1;
  if (seated) k *= 0.5;
  if (!terminal) k *= 1.5;
  const cozy = cozyAt(layout, x, y);
  k *= 1 - Math.min(0.25, cozy * 0.05);
  return k;
}

/** Standing spots in the queue line, nearest to the window first. */
export const QUEUE_SPOTS: [number, number][] = [
  [6, 1],
  [5, 1],
  [6, 2],
  [5, 2],
  [6, 3],
  [5, 3],
  [6, 4],
  [5, 4],
  [6, 5],
  [5, 5],
  [6, 6],
  [5, 6],
];

export const WINDOW_SPOT: [number, number] = [6, 0];
export const DOOR: [number, number] = [5.5, 7.8];
