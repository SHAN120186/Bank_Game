import type { Rng } from '../core/Rng';
import type { Vec2 } from '../core/types';
import { CollisionLayer, type CollisionWorld } from './CollisionWorld';

/**
 * Navigation grid built from the static colliders (Nav layer), with A* and path smoothing.
 * The web counterpart of the TZ's NavMeshAgent: agents ask for a path and steer along it.
 *
 * A cell is walkable when a circle of `agentRadius` at its centre touches no Nav collider, so a
 * path made of cell centres is always collision-free for agents up to that radius.
 */
export interface NavGridOptions {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Cell size in metres. Default 0.5. */
  cellSize?: number;
  /** Clearance radius baked into the grid. Default 0.42. */
  agentRadius?: number;
}

export interface NavPath {
  /** Waypoints from just after the start to the goal (the start itself is not included). */
  readonly points: Vec2[];
  /** Total length in metres. */
  length: number;
}

const SQRT2 = Math.SQRT2;

export class NavGrid {
  readonly cellSize: number;
  readonly agentRadius: number;
  readonly minX: number;
  readonly minZ: number;
  readonly cols: number;
  readonly rows: number;
  /** 1 = walkable. Row-major, index = row * cols + col. */
  readonly walkable: Uint8Array;

  // A* scratch buffers, reused between searches (stamped by `searchId`).
  private readonly gScore: Float32Array;
  private readonly fScore: Float32Array;
  private readonly cameFrom: Int32Array;
  private readonly stamp: Uint32Array;
  private readonly closed: Uint32Array;
  private readonly heap: Int32Array;
  private heapSize = 0;
  private searchId = 0;

  constructor(options: NavGridOptions) {
    this.cellSize = options.cellSize ?? 0.5;
    this.agentRadius = options.agentRadius ?? 0.42;
    this.minX = options.minX;
    this.minZ = options.minZ;
    this.cols = Math.max(1, Math.ceil((options.maxX - options.minX) / this.cellSize));
    this.rows = Math.max(1, Math.ceil((options.maxZ - options.minZ) / this.cellSize));
    const n = this.cols * this.rows;
    this.walkable = new Uint8Array(n);
    this.gScore = new Float32Array(n);
    this.fScore = new Float32Array(n);
    this.cameFrom = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heap = new Int32Array(n * 4 + 16);
  }

  /** Builds a grid for the given bounds from the world's Nav colliders. */
  static fromWorld(world: CollisionWorld, options: NavGridOptions): NavGrid {
    const grid = new NavGrid(options);
    grid.rebuild(world);
    return grid;
  }

  /** Recomputes every cell (or only those inside the given rectangle, e.g. after a door changed). */
  rebuild(world: CollisionWorld, minX = -Infinity, maxX = Infinity, minZ = -Infinity, maxZ = Infinity): void {
    const c0 = Math.max(0, this.col(minX - this.agentRadius));
    const c1 = Math.min(this.cols - 1, this.col(maxX + this.agentRadius));
    const r0 = Math.max(0, this.row(minZ - this.agentRadius));
    const r1 = Math.min(this.rows - 1, this.row(maxZ + this.agentRadius));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const x = this.cellX(c);
        const z = this.cellZ(r);
        this.walkable[r * this.cols + c] = world.circleBlocked(x, z, this.agentRadius, CollisionLayer.Nav) ? 0 : 1;
      }
    }
  }

  // ---- coordinates ---------------------------------------------------------------------------

  col(x: number): number {
    return Math.floor((x - this.minX) / this.cellSize);
  }
  row(z: number): number {
    return Math.floor((z - this.minZ) / this.cellSize);
  }
  cellX(col: number): number {
    return this.minX + (col + 0.5) * this.cellSize;
  }
  cellZ(row: number): number {
    return this.minZ + (row + 0.5) * this.cellSize;
  }
  inBounds(col: number, row: number): boolean {
    return col >= 0 && row >= 0 && col < this.cols && row < this.rows;
  }
  isCellWalkable(col: number, row: number): boolean {
    return this.inBounds(col, row) && this.walkable[row * this.cols + col] === 1;
  }
  /** True when the point lies in a walkable cell. */
  isWalkable(x: number, z: number): boolean {
    return this.isCellWalkable(this.col(x), this.row(z));
  }

  /**
   * Centre of the walkable cell nearest to the point (spiral search up to maxRadius metres).
   * Returns null when there is none.
   */
  nearestWalkable(x: number, z: number, maxRadius = 6, out: Vec2 = { x: 0, z: 0 }): Vec2 | null {
    const c0 = this.col(x);
    const r0 = this.row(z);
    if (this.isCellWalkable(c0, r0)) {
      out.x = x;
      out.z = z;
      return out;
    }
    const maxRing = Math.ceil(maxRadius / this.cellSize);
    let bestD = Infinity;
    let found = false;
    for (let ring = 1; ring <= maxRing; ring++) {
      for (let dr = -ring; dr <= ring; dr++) {
        for (let dc = -ring; dc <= ring; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
          const c = c0 + dc;
          const r = r0 + dr;
          if (!this.isCellWalkable(c, r)) continue;
          const cx = this.cellX(c);
          const cz = this.cellZ(r);
          const d = (cx - x) * (cx - x) + (cz - z) * (cz - z);
          if (d < bestD) {
            bestD = d;
            out.x = cx;
            out.z = cz;
            found = true;
          }
        }
      }
      // One more ring can still hold a closer cell (corners of this ring are far away).
      if (found && ring * this.cellSize > Math.sqrt(bestD)) break;
    }
    return found ? out : null;
  }

  /** Uniformly random walkable point (cell centre). Returns null on a fully blocked grid. */
  randomWalkable(rng: Rng, out: Vec2 = { x: 0, z: 0 }): Vec2 | null {
    for (let tries = 0; tries < 64; tries++) {
      const c = rng.int(0, this.cols - 1);
      const r = rng.int(0, this.rows - 1);
      if (this.walkable[r * this.cols + c] === 1) {
        out.x = this.cellX(c);
        out.z = this.cellZ(r);
        return out;
      }
    }
    return null;
  }

  /** True when the straight segment only crosses walkable cells (grid line of sight). */
  segmentWalkable(ax: number, az: number, bx: number, bz: number): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-6) return this.isWalkable(ax, az);
    // Sample finer than a cell; with the agent radius baked into the grid this is conservative enough.
    const steps = Math.ceil(dist / (this.cellSize * 0.4));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (!this.isWalkable(ax + dx * t, az + dz * t)) return false;
    }
    return true;
  }

  // ---- pathfinding ---------------------------------------------------------------------------

  /**
   * A* from a to b with string-pulling. Start and goal are snapped to the nearest walkable cell.
   * Returns null when no path exists. `out` is reused when given (its points array is refilled).
   */
  findPath(ax: number, az: number, bx: number, bz: number, out?: NavPath, smooth = true): NavPath | null {
    const start = this.nearestWalkable(ax, az, 4, tmpA);
    const goal = this.nearestWalkable(bx, bz, 4, tmpB);
    if (!start || !goal) return null;
    const sc = this.col(start.x);
    const sr = this.row(start.z);
    const gc = this.col(goal.x);
    const gr = this.row(goal.z);
    const startIdx = sr * this.cols + sc;
    const goalIdx = gr * this.cols + gc;
    const path: NavPath = out ?? { points: [], length: 0 };
    path.points.length = 0;
    path.length = 0;

    if (startIdx === goalIdx || this.segmentWalkable(start.x, start.z, goal.x, goal.z)) {
      path.points.push({ x: goal.x, z: goal.z });
      path.length = Math.hypot(goal.x - ax, goal.z - az);
      return path;
    }

    if (!this.search(startIdx, goalIdx)) return null;

    // Reconstruct goal -> start, then reverse.
    const cells: number[] = scratchCells;
    cells.length = 0;
    for (let i = goalIdx; i !== startIdx; i = this.cameFrom[i] as number) cells.push(i);
    cells.reverse();

    const raw: Vec2[] = scratchRaw;
    raw.length = 0;
    for (const idx of cells) {
      const c = idx % this.cols;
      const r = (idx - c) / this.cols;
      raw.push({ x: this.cellX(c), z: this.cellZ(r) });
    }
    // Finish exactly on the requested goal when it is itself walkable.
    const last = raw[raw.length - 1] as Vec2;
    last.x = goal.x;
    last.z = goal.z;

    if (smooth) {
      let fromX = start.x;
      let fromZ = start.z;
      let i = 0;
      while (i < raw.length) {
        // Furthest waypoint visible from the current anchor.
        let j = raw.length - 1;
        while (j > i) {
          const p = raw[j] as Vec2;
          if (this.segmentWalkable(fromX, fromZ, p.x, p.z)) break;
          j--;
        }
        const p = raw[j] as Vec2;
        path.points.push({ x: p.x, z: p.z });
        fromX = p.x;
        fromZ = p.z;
        i = j + 1;
      }
    } else {
      for (const p of raw) path.points.push({ x: p.x, z: p.z });
    }

    let px = ax;
    let pz = az;
    for (const p of path.points) {
      path.length += Math.hypot(p.x - px, p.z - pz);
      px = p.x;
      pz = p.z;
    }
    return path;
  }

  private search(startIdx: number, goalIdx: number): boolean {
    const cols = this.cols;
    const rows = this.rows;
    const id = ++this.searchId;
    const gc = goalIdx % cols;
    const gr = (goalIdx - gc) / cols;
    this.heapSize = 0;
    this.gScore[startIdx] = 0;
    this.fScore[startIdx] = this.heuristic(startIdx % cols, Math.floor(startIdx / cols), gc, gr);
    this.stamp[startIdx] = id;
    this.cameFrom[startIdx] = -1;
    this.push(startIdx);

    while (this.heapSize > 0) {
      const current = this.pop();
      if (current === goalIdx) return true;
      if (this.closed[current] === id) continue;
      this.closed[current] = id;
      const c = current % cols;
      const r = (current - c) / cols;
      const g = this.gScore[current] as number;
      for (let dr = -1; dr <= 1; dr++) {
        const nr = r + dr;
        if (nr < 0 || nr >= rows) continue;
        for (let dc = -1; dc <= 1; dc++) {
          if (dc === 0 && dr === 0) continue;
          const nc = c + dc;
          if (nc < 0 || nc >= cols) continue;
          const ni = nr * cols + nc;
          if (this.walkable[ni] !== 1 || this.closed[ni] === id) continue;
          // No corner cutting: a diagonal step needs both orthogonal neighbours free.
          if (dc !== 0 && dr !== 0) {
            if (this.walkable[r * cols + nc] !== 1 || this.walkable[nr * cols + c] !== 1) continue;
          }
          const ng = g + (dc !== 0 && dr !== 0 ? SQRT2 : 1);
          if (this.stamp[ni] === id && ng >= (this.gScore[ni] as number)) continue;
          this.stamp[ni] = id;
          this.gScore[ni] = ng;
          this.fScore[ni] = ng + this.heuristic(nc, nr, gc, gr);
          this.cameFrom[ni] = current;
          this.push(ni);
        }
      }
    }
    return false;
  }

  /** Octile distance. */
  private heuristic(c: number, r: number, gc: number, gr: number): number {
    const dx = Math.abs(c - gc);
    const dz = Math.abs(r - gr);
    return dx + dz + (SQRT2 - 2) * Math.min(dx, dz);
  }

  // Binary min-heap on fScore. Stale duplicates are skipped through the closed set.
  private push(idx: number): void {
    if (this.heapSize >= this.heap.length - 1) return;
    let i = ++this.heapSize;
    const f = this.fScore[idx] as number;
    while (i > 1) {
      const parent = i >> 1;
      const p = this.heap[parent] as number;
      if ((this.fScore[p] as number) <= f) break;
      this.heap[i] = p;
      i = parent;
    }
    this.heap[i] = idx;
  }

  private pop(): number {
    const top = this.heap[1] as number;
    const last = this.heap[this.heapSize--] as number;
    if (this.heapSize > 0) {
      const f = this.fScore[last] as number;
      let i = 1;
      for (;;) {
        let child = i << 1;
        if (child > this.heapSize) break;
        if (
          child < this.heapSize &&
          (this.fScore[this.heap[child + 1] as number] as number) < (this.fScore[this.heap[child] as number] as number)
        ) {
          child++;
        }
        const ch = this.heap[child] as number;
        if ((this.fScore[ch] as number) >= f) break;
        this.heap[i] = ch;
        i = child;
      }
      this.heap[i] = last;
    }
    return top;
  }
}

const tmpA: Vec2 = { x: 0, z: 0 };
const tmpB: Vec2 = { x: 0, z: 0 };
const scratchCells: number[] = [];
const scratchRaw: Vec2[] = [];
