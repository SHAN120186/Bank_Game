import { upgradeCost, type UpgradeDefinition } from '../configs/UpgradeDefinition';
import type { GameContext } from '../core/GameContext';
import type { Disposer } from '../core/types';

export type UpgradeBlockReason = 'unknown' | 'maxRank' | 'currency' | 'level' | 'requires';

export interface UpgradeAvailability {
  ok: boolean;
  reason: UpgradeBlockReason | null;
  /** Price of the next rank (0 at max rank). */
  cost: number;
  rank: number;
  maxRank: number;
}

/**
 * Purchased upgrade ranks and their effects. Ranks live in the save (profile.upgrades); every
 * rank is applied as permanent stat modifiers with source `upgrade:<id>` plus the definition's
 * optional onApply hook. Publishes `upgradePurchased`.
 */
export class UpgradeManager {
  private readonly applied = new Map<string, Disposer | null>();

  constructor(private readonly ctx: GameContext) {}

  get currency(): number {
    return this.ctx.save.data.profile.currency;
  }

  /** Adds (or removes, when negative) currency; never drops below 0. Persists. */
  addCurrency(amount: number): number {
    const p = this.ctx.save.data.profile;
    p.currency = Math.max(0, Math.floor(p.currency + amount));
    this.ctx.save.commit();
    return p.currency;
  }

  rank(upgradeId: string): number {
    return this.ctx.save.data.profile.upgrades[upgradeId] ?? 0;
  }

  availability(upgradeId: string): UpgradeAvailability {
    const def = this.ctx.registries.upgrades.get(upgradeId);
    if (!def) return { ok: false, reason: 'unknown', cost: 0, rank: 0, maxRank: 0 };
    const rank = this.rank(upgradeId);
    const base = { rank, maxRank: def.maxRank };
    if (rank >= def.maxRank) return { ok: false, reason: 'maxRank', cost: 0, ...base };
    const cost = upgradeCost(def, rank + 1);
    if ((def.requiredLevel ?? 1) > this.ctx.player.stats.level) return { ok: false, reason: 'level', cost, ...base };
    if (def.requires?.some((id) => this.rank(id) < 1)) return { ok: false, reason: 'requires', cost, ...base };
    if (cost > this.currency) return { ok: false, reason: 'currency', cost, ...base };
    return { ok: true, reason: null, cost, ...base };
  }

  /** Buys the next rank when allowed. Returns true on success. */
  purchase(upgradeId: string): boolean {
    const a = this.availability(upgradeId);
    if (!a.ok) return false;
    const profile = this.ctx.save.data.profile;
    profile.currency -= a.cost;
    profile.upgrades[upgradeId] = a.rank + 1;
    this.ctx.save.commit();
    this.apply(this.ctx.registries.upgrades.require(upgradeId));
    this.ctx.player.stats.flush();
    this.ctx.events.emit('upgradePurchased', { upgradeId, rank: a.rank + 1, cost: a.cost });
    return true;
  }

  /** Sets a rank directly (debug, tests), re-applies it and writes the save. */
  setRank(upgradeId: string, rank: number): void {
    const def = this.ctx.registries.upgrades.get(upgradeId);
    if (!def) return;
    this.ctx.save.data.profile.upgrades[upgradeId] = Math.max(0, Math.min(def.maxRank, Math.floor(rank)));
    this.ctx.save.commit();
    this.apply(def);
    this.ctx.player.stats.flush();
  }

  /** (Re)applies every owned upgrade. Called at boot and after a save is loaded. */
  applyAll(): void {
    for (const def of this.ctx.registries.upgrades.all()) this.apply(def);
  }

  /** Forgets all ranks (new game) and writes the save. */
  resetAll(): void {
    this.ctx.save.data.profile.upgrades = {};
    this.ctx.save.commit();
    this.applyAll();
    this.ctx.player.stats.flush();
  }

  private apply(def: UpgradeDefinition): void {
    const source = `upgrade:${def.id}`;
    const stats = this.ctx.player.stats;
    stats.removeModifiersBySource(source);
    this.applied.get(def.id)?.();
    this.applied.delete(def.id);
    const rank = this.rank(def.id);
    if (rank <= 0) return;
    (def.modifiers?.(rank) ?? []).forEach((m, i) => {
      stats.addModifier({ id: `${source}:${i}`, source, stat: m.stat, op: m.op, value: m.value });
    });
    try {
      this.applied.set(def.id, def.onApply?.(this.ctx, rank) ?? null);
    } catch (error) {
      console.error(`[Upgrades] onApply of "${def.id}" threw`, error);
    }
  }
}
