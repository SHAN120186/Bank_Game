import type { Combatant, EnemyHandle, EnemySpawnOptions, IEnemyManager } from '../core/contracts';
import type { GameContext } from '../core/GameContext';
import { SystemOrder, type GameSystem } from '../core/Systems';
import type { Vec2 } from '../core/types';
import { AttackTokenPool } from './AttackTokens';
import { EnemyController, type EnemyHost } from './EnemyController';
import { EnemyVisualKit } from './EnemyVisuals';

/**
 * Owns every live enemy (TZ: the enemy side of the fight). It is both the `enemies` service and
 * the AI system of the loop:
 *
 *   ctx.services.enemies.spawn('thug', x, z, { entryId: 'main-door', alerted: true })
 *
 * Types come from ctx.registries.enemies (src/ai/types/*.ts). Publishes `enemySpawned`,
 * `enemyDowned` and `enemyDespawned`; the controllers publish the per-enemy events.
 */
export class EnemyManager implements IEnemyManager, GameSystem, EnemyHost {
  readonly id = 'enemies';
  readonly order = SystemOrder.AI;
  readonly kit = new EnemyVisualKit();
  readonly tokens: AttackTokenPool;
  private readonly list: EnemyController[] = [];
  private readonly byId = new Map<number, EnemyController>();
  private fighting = 0;
  private updating = false;
  private dirty = false;
  private readonly warned = new Set<string>();

  private readonly offLanguage: () => void;

  constructor(readonly ctx: GameContext) {
    this.tokens = new AttackTokenPool(ctx.config.balance.enemyAttackTokens);
    // Marker labels are handed over already localised, so they are written again on a switch.
    this.offLanguage = ctx.events.on('languageChanged', () => {
      for (const enemy of this.list) enemy.refreshMarkerLabel();
    });
  }

  // ---- IEnemyManager -----------------------------------------------------------------------------

  get enemies(): readonly EnemyHandle[] {
    return this.list;
  }

  /** EnemyHost: the same list, typed as controllers. */
  get all(): readonly EnemyController[] {
    return this.list;
  }

  get aliveCount(): number {
    return this.fighting;
  }

  spawn(type: string, x: number, z: number, opts: EnemySpawnOptions = {}): EnemyHandle | null {
    const ctx = this.ctx;
    const def = ctx.registries.enemies.get(type);
    if (!def) {
      if (!this.warned.has(type)) {
        this.warned.add(type);
        console.warn(`[Enemies] unknown enemy type "${type}". Known: ${ctx.registries.enemies.ids().join(', ') || '(none)'}`);
      }
      return null;
    }
    const level = ctx.level;
    if (!level) return null;
    const enemy = new EnemyController(ctx.nextEntityId(), def, this, level, x, z, opts);
    this.list.push(enemy);
    this.byId.set(enemy.id, enemy);
    // Reachable by every swing, shot and blast of a hostile team.
    ctx.damage.registerTarget(enemy);
    this.fighting++;
    ctx.events.emit('enemySpawned', {
      enemyId: enemy.id,
      enemyType: enemy.type,
      level: enemy.level,
      waveId: enemy.waveId,
      x: enemy.position.x,
      z: enemy.position.z,
    });
    return enemy;
  }

  getById(id: number): EnemyHandle | undefined {
    return this.byId.get(id);
  }

  queryRadius(center: Vec2, radius: number, out: EnemyHandle[]): EnemyHandle[] {
    const list = this.list;
    const start = out.length;
    for (let i = 0; i < list.length; i++) {
      const e = list[i] as EnemyController;
      if (!e.alive) continue;
      const d = Math.hypot(e.position.x - center.x, e.position.z - center.z);
      if (d > radius) continue;
      // Insertion sort by distance into the part of `out` this call appended (the lists are short).
      let j = out.length;
      out.push(e);
      while (j > start) {
        const o = out[j - 1] as EnemyHandle;
        if (Math.hypot(o.position.x - center.x, o.position.z - center.z) <= d) break;
        out[j] = o;
        j--;
      }
      out[j] = e;
    }
    return out;
  }

  knockOutAll(sourceId = 'debug'): number {
    let n = 0;
    for (const e of this.list.slice()) {
      if (!e.alive) continue;
      e.knockOut(sourceId);
      n++;
    }
    return n;
  }

  clear(): void {
    for (const e of this.list.slice()) e.despawn();
    this.compact();
    this.list.length = 0;
    this.byId.clear();
    this.fighting = 0;
    this.tokens.clear();
  }

  // ---- EnemyHost -----------------------------------------------------------------------------------

  alertAllies(source: EnemyController, target: Combatant, radius: number): void {
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const e = list[i] as EnemyController;
      if (e === source || !e.alive || e.aiState !== 'Patrol') continue;
      if (Math.hypot(e.position.x - source.position.x, e.position.z - source.position.z) > radius) continue;
      e.alert(target);
    }
  }

  staggerAttacks(source: EnemyController, seconds: number): void {
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const e = list[i] as EnemyController;
      if (e !== source && e.alive) e.delayAttack(seconds);
    }
  }

  onDowned(enemy: EnemyController): void {
    this.fighting = Math.max(0, this.fighting - 1);
    this.ctx.events.emit('enemyDowned', {
      enemyId: enemy.id,
      enemyType: enemy.type,
      waveId: enemy.waveId,
      x: enemy.position.x,
      z: enemy.position.z,
    });
  }

  onDespawned(enemy: EnemyController): void {
    const wasDowned = enemy.knockedOut;
    if (!wasDowned) this.fighting = Math.max(0, this.fighting - 1);
    this.byId.delete(enemy.id);
    this.ctx.damage.unregisterTarget(enemy);
    this.tokens.release(enemy.id);
    if (this.updating) this.dirty = true;
    else this.compact();
    this.ctx.events.emit('enemyDespawned', { enemyId: enemy.id, enemyType: enemy.type, waveId: enemy.waveId, wasDowned });
  }

  // ---- GameSystem ------------------------------------------------------------------------------------

  fixedUpdate(dt: number): void {
    const list = this.list;
    this.updating = true;
    // Enemies spawned during the step (deployables, reinforcements) get their first update next step.
    const n = list.length;
    for (let i = 0; i < n; i++) {
      const e = list[i];
      if (!e) break;
      e.update(dt);
    }
    this.updating = false;
    if (this.dirty) this.compact();
  }

  frameUpdate(visualDt: number, alpha: number): void {
    const list = this.list;
    for (let i = 0; i < list.length; i++) (list[i] as EnemyController).frameUpdate(visualDt, alpha);
  }

  onFloorUnloading(): void {
    this.clear();
  }

  snapshot(): unknown {
    return {
      count: this.list.length,
      alive: this.fighting,
      tokens: { capacity: this.tokens.capacity, inUse: this.tokens.inUse, holders: this.tokens.holders() },
      list: this.list.map((e) => e.describe()),
    };
  }

  dispose(): void {
    this.offLanguage();
    this.clear();
    this.kit.dispose();
  }

  private compact(): void {
    this.dirty = false;
    const list = this.list;
    let w = 0;
    for (let r = 0; r < list.length; r++) {
      const e = list[r] as EnemyController;
      if (e.isDespawned) continue;
      list[w++] = e;
    }
    list.length = w;
  }
}
