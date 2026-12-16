import { scaledWaveCount } from '../configs/balance';
import type { WaveDefinition, WaveGroup } from '../configs/WaveDefinition';
import type { IWaveManager } from '../core/contracts';
import type { GameContext } from '../core/GameContext';
import { SystemOrder, type GameSystem } from '../core/Systems';
import type { Disposer } from '../core/types';
import type { Level } from './Level';

interface SpawnQueue {
  type: string;
  left: number;
  entry: string;
  /** Wave time at which the next enemy of this queue may appear. */
  nextAt: number;
  interval: number;
  levelBonus: number;
  patrolRoute: string | undefined;
  ownerId: number | undefined;
}

type WavePhase = 'idle' | 'delay' | 'running' | 'done';

/**
 * Runs the wave list of the loaded floor (TZ WaveManager).
 *
 *   start() -> [startDelay] -> wave 1: groups spawn through the entry doors, one enemy every
 *   `interval` seconds, never more than `maxAlive` fighting at once -> all down: `waveCleared`
 *   -> [startDelay of the next] -> ... -> last wave down: `allWavesCleared`.
 *
 * - Enemy counts grow with the day (balance.scaledWaveCount).
 * - A group whose enemy type is not registered is skipped (reported once, listed in
 *   `skippedTypes`); a wave left without any group is dropped from the list.
 * - Alive counts follow the enemy manager's `enemyDowned` / `enemyDespawned` events; whether a
 *   wave is over is decided in this system's own step, so the order of events inside a step
 *   never matters.
 * - A boss asks for help with requestReinforcements(): the groups join the running wave.
 * - load(waves) replaces the floor's list (scripted encounters, tests) until the floor unloads;
 *   load(null) goes back to the floor's own list.
 */
export class WaveManager implements IWaveManager, GameSystem {
  readonly id = 'waves';
  readonly order = SystemOrder.Waves;
  private level: Level | null = null;
  private list: WaveDefinition[] = [];
  /** Wave list given through load(); it wins over the floor's own list until the floor unloads. */
  private override: readonly WaveDefinition[] | null = null;
  private skipped: string[] = [];
  private phase: WavePhase = 'idle';
  private index = -1;
  private delayLeft = 0;
  private waveTime = 0;
  private readonly queues: SpawnQueue[] = [];
  private pending = 0;
  private alive = 0;
  private anyEntry = 0;
  private readonly entryReadyAt = new Map<string, number>();
  private readonly disposers: Disposer[] = [];
  private readonly warned = new Set<string>();

  constructor(private readonly ctx: GameContext) {
    this.disposers.push(
      ctx.events.on('enemyDowned', ({ waveId }) => this.onEnemyGone(waveId)),
      ctx.events.on('enemyDespawned', ({ waveId, wasDowned }) => {
        if (!wasDowned) this.onEnemyGone(waveId);
      }),
      // Leaving for the menu ends the wave list even when the floor itself is kept as the backdrop.
      ctx.events.on('gameStateChanged', ({ to }) => {
        if (to === 'MainMenu') this.resetProgress();
      }),
    );
  }

  // ---- IWaveManager ------------------------------------------------------------------------------

  get active(): boolean {
    return this.phase === 'delay' || this.phase === 'running';
  }
  get waveIndex(): number {
    return this.index;
  }
  get waveCount(): number {
    return this.list.length;
  }
  get remaining(): number {
    return this.phase === 'running' ? this.pending + this.alive : 0;
  }
  get aliveCount(): number {
    return this.phase === 'running' ? this.alive : 0;
  }
  get cleared(): boolean {
    return this.phase === 'done';
  }
  get skippedTypes(): readonly string[] {
    return this.skipped;
  }
  get waves(): readonly WaveDefinition[] {
    return this.list;
  }
  /** The running wave, or the one about to start; null outside a wave list. */
  get currentWave(): WaveDefinition | null {
    return this.list[this.index] ?? null;
  }
  /** Seconds until the next wave starts (0 while one is running). */
  get timeToNextWave(): number {
    return this.phase === 'delay' ? Math.max(0, this.delayLeft) : 0;
  }

  start(): void {
    const level = this.ctx.level;
    if (!level) return;
    this.prepare(level);
    this.resetProgress();
    if (this.list.length === 0) return;
    this.beginDelay(0);
  }

  load(waves: readonly WaveDefinition[] | null): void {
    this.override = waves ? waves.slice() : null;
    this.resetProgress();
    const level = this.ctx.level;
    if (level) this.prepare(level);
  }

  requestReinforcements(groups: readonly WaveGroup[], sourceId?: number): number {
    if (this.phase !== 'running') return 0;
    const wave = this.list[this.index];
    if (!wave) return 0;
    let total = 0;
    for (const group of groups) total += this.enqueue(group, sourceId);
    if (total > 0) this.ctx.events.emit('waveReinforcements', { waveId: wave.id, count: total, sourceId: sourceId ?? null });
    return total;
  }

  reset(): void {
    this.resetProgress();
  }

  // ---- GameSystem ------------------------------------------------------------------------------------

  onFloorLoaded(level: Level): void {
    this.prepare(level);
    this.resetProgress();
  }

  onFloorUnloading(): void {
    this.resetProgress();
    this.level = null;
    this.override = null;
    this.list = [];
    this.skipped = [];
  }

  fixedUpdate(dt: number): void {
    if (this.phase === 'delay') {
      this.delayLeft -= dt;
      // Rounding noise must not cost a step: a 2.5 s delay is exactly 150 steps.
      if (this.delayLeft <= 1e-9) this.beginWave();
      return;
    }
    if (this.phase !== 'running') return;
    const wave = this.list[this.index];
    if (!wave) return;
    this.waveTime += dt;
    if (this.pending > 0) this.spawnDue(wave);
    if (this.pending <= 0 && this.alive <= 0) this.finishWave(wave);
  }

  snapshot(): unknown {
    const wave = this.currentWave;
    return {
      phase: this.phase,
      active: this.active,
      cleared: this.cleared,
      waveIndex: this.index,
      waveCount: this.list.length,
      waveId: wave?.id ?? null,
      delayLeft: Math.round(Math.max(0, this.delayLeft) * 1000) / 1000,
      pending: this.pending,
      alive: this.alive,
      remaining: this.remaining,
      skippedTypes: this.skipped.slice(),
    };
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers.length = 0;
    this.resetProgress();
  }

  // ---- internals -------------------------------------------------------------------------------------

  /** Reads the floor's wave list and drops what cannot be spawned. */
  private prepare(level: Level): void {
    const known = this.ctx.registries.enemies;
    this.level = level;
    const skipped: string[] = [];
    const waves: WaveDefinition[] = [];
    for (const wave of this.override ?? level.waves) {
      let usable = false;
      for (const group of wave.groups) {
        if (known.has(group.enemyType)) usable = usable || group.count > 0;
        else if (!skipped.includes(group.enemyType)) skipped.push(group.enemyType);
      }
      if (usable) waves.push(wave);
    }
    this.list = waves;
    this.skipped = skipped;
    if (skipped.length > 0) {
      const key = `${level.id}:${skipped.join(',')}`;
      if (!this.warned.has(key)) {
        this.warned.add(key);
        console.warn(`[Waves] floor "${level.id}" names enemy types that are not registered: ${skipped.join(', ')}. Their groups are skipped.`);
      }
    }
  }

  private resetProgress(): void {
    this.phase = 'idle';
    this.index = -1;
    this.delayLeft = 0;
    this.waveTime = 0;
    this.queues.length = 0;
    this.pending = 0;
    this.alive = 0;
    this.anyEntry = 0;
    this.entryReadyAt.clear();
  }

  private beginDelay(index: number): void {
    const wave = this.list[index] as WaveDefinition;
    this.index = index;
    this.phase = 'delay';
    // Between waves there is always at least the intermission to breathe.
    this.delayLeft = index === 0 ? wave.startDelay : Math.max(wave.startDelay, this.ctx.config.balance.waveIntermission);
    if (this.delayLeft <= 0) this.beginWave();
  }

  private beginWave(): void {
    const wave = this.list[this.index];
    if (!wave) return;
    this.phase = 'running';
    this.waveTime = 0;
    this.queues.length = 0;
    this.pending = 0;
    this.alive = 0;
    this.entryReadyAt.clear();
    for (const group of wave.groups) this.enqueue(group, undefined);
    this.ctx.events.emit('waveStarted', { waveId: wave.id, index: this.index, total: this.list.length, boss: wave.boss ?? false });
  }

  private enqueue(group: WaveGroup, ownerId: number | undefined): number {
    const ctx = this.ctx;
    if (!ctx.registries.enemies.has(group.enemyType)) return 0;
    const count = scaledWaveCount(group.count, ctx.run.day, ctx.config.balance);
    if (count <= 0) return 0;
    this.queues.push({
      type: group.enemyType,
      left: count,
      entry: group.entry,
      nextAt: this.waveTime + (group.delay ?? 0),
      interval: group.interval ?? ctx.config.balance.waveSpawnInterval,
      levelBonus: group.levelBonus ?? 0,
      patrolRoute: group.patrolRoute,
      ownerId,
    });
    this.pending += count;
    return count;
  }

  private spawnDue(wave: WaveDefinition): void {
    const cap = wave.maxAlive ?? Infinity;
    const queues = this.queues;
    for (let i = 0; i < queues.length; i++) {
      const q = queues[i] as SpawnQueue;
      if (q.left <= 0 || this.waveTime < q.nextAt - 1e-9) continue;
      if (this.alive >= cap) return;
      const entryId = this.pickEntry(q.entry);
      if (entryId !== null && this.waveTime < (this.entryReadyAt.get(entryId) ?? 0) - 1e-9) continue;
      q.left--;
      this.pending--;
      q.nextAt = this.waveTime + q.interval;
      if (entryId !== null) this.entryReadyAt.set(entryId, this.waveTime + this.ctx.config.balance.waveEntrySpacing);
      if (this.spawnOne(wave, q, entryId)) this.alive++;
    }
  }

  private spawnOne(wave: WaveDefinition, q: SpawnQueue, entryId: string | null): boolean {
    const ctx = this.ctx;
    const level = this.level;
    let x = 0;
    let z = 0;
    if (entryId === null && level) {
      // A floor without entry doors: fall back to its 'enemy' spawn points, else the middle of the room.
      const points = level.spawnPointsWithTag('enemy');
      const p = points[this.anyEntry++ % Math.max(1, points.length)];
      const b = level.def.bounds;
      x = p ? p.x : (b.minX + b.maxX) / 2;
      z = p ? p.z : (b.minZ + b.maxZ) / 2;
    }
    const enemy = ctx.services.enemies.spawn(q.type, x, z, {
      entryId: entryId ?? undefined,
      waveId: wave.id,
      // A group with a patrol route walks it until it notices the hero; the others come for him.
      alerted: q.patrolRoute === undefined,
      patrolRoute: q.patrolRoute,
      levelBonus: q.levelBonus,
      ownerId: q.ownerId,
    });
    return enemy !== null;
  }

  /** Resolves a group's entry: a door id, 'any' (rotating through the doors), or null without doors. */
  private pickEntry(entry: string): string | null {
    const level = this.level;
    if (!level) return null;
    const entries = level.enemyEntries;
    if (entries.length === 0) return null;
    if (entry !== 'any' && level.getEnemyEntry(entry)) return entry;
    if (entry !== 'any') {
      const key = `${level.id}:entry:${entry}`;
      if (!this.warned.has(key)) {
        this.warned.add(key);
        console.warn(`[Waves] floor "${level.id}" has no enemy entry "${entry}"; using the other doors.`);
      }
    }
    // Rotate through the doors, one step per attempt.
    const pick = entries[this.anyEntry % entries.length];
    this.anyEntry++;
    return pick ? pick.id : null;
  }

  private onEnemyGone(waveId: string | null): void {
    if (this.phase !== 'running' || waveId === null) return;
    const wave = this.list[this.index];
    if (!wave || wave.id !== waveId) return;
    this.alive = Math.max(0, this.alive - 1);
  }

  private finishWave(wave: WaveDefinition): void {
    const ctx = this.ctx;
    const index = this.index;
    const total = this.list.length;
    this.queues.length = 0;
    ctx.events.emit('waveCleared', { waveId: wave.id, index, total });
    // A listener may have reset or restarted the manager.
    if (this.phase !== 'running' || this.index !== index) return;
    if (index + 1 < total) {
      this.beginDelay(index + 1);
      return;
    }
    this.phase = 'done';
    ctx.events.emit('allWavesCleared', { floorId: this.level?.id ?? ctx.run.floorId ?? '' });
  }
}
