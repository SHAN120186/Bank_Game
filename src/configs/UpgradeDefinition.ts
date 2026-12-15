import type { GameContext } from '../core/GameContext';
import type { LocParams } from '../core/Loc';
import type { RegistryEntry } from '../core/Registry';
import type { Disposer } from '../core/types';
import type { StatModifier } from '../player/PlayerStats';

/**
 * Upgrade tree (TZ UpgradeShop). Three branches:
 *  - 'employee' - «Сотрудник месяца»: karma and coffee buffs
 *  - 'visor'    - «Очки 2.0»: AR abilities and crits
 *  - 'security' - «Служба безопасности»: combat moves and shields
 *
 * Files in `src/configs/upgrades/` default-export an UpgradeDefinition or an array of them.
 * UpgradeManager applies the purchased ranks as permanent stat modifiers (source `upgrade:<id>`).
 */
export type UpgradeBranch = 'employee' | 'visor' | 'security';

export const UPGRADE_BRANCHES: ReadonlyArray<{ id: UpgradeBranch; nameKey: string; descKey: string }> = [
  { id: 'employee', nameKey: 'upgrades.branch.employee.name', descKey: 'upgrades.branch.employee.desc' },
  { id: 'visor', nameKey: 'upgrades.branch.visor.name', descKey: 'upgrades.branch.visor.desc' },
  { id: 'security', nameKey: 'upgrades.branch.security.name', descKey: 'upgrades.branch.security.desc' },
];

/** A stat modifier without the bookkeeping fields the manager fills in (id, source). */
export type UpgradeModifier = Pick<StatModifier, 'stat' | 'op' | 'value'>;

export interface UpgradeDefinition extends RegistryEntry {
  readonly id: string;
  branch: UpgradeBranch;
  /** Row in the branch, 1 = top. */
  tier: number;
  nameKey: string;
  descKey: string;
  icon: string;
  maxRank: number;
  /** Price of each rank: costs[0] buys rank 1. A shorter array repeats its last entry. */
  costs: number[];
  /** Upgrades that must have at least one rank first. */
  requires?: string[];
  /** Minimum hero level. */
  requiredLevel?: number;
  /** Permanent stat modifiers for the given rank (total effect at that rank, not per step). */
  modifiers?(rank: number): UpgradeModifier[];
  /** Non-stat effects (unlock a move, add a gadget charge). Runs whenever the rank is (re)applied. */
  onApply?(ctx: GameContext, rank: number): void | Disposer;
  /** Parameters for the description text at the given rank. */
  describe?(rank: number): LocParams;
}

/** Price of buying `rank` (1-based) of an upgrade. */
export function upgradeCost(def: UpgradeDefinition, rank: number): number {
  if (def.costs.length === 0) return 0;
  const i = Math.min(def.costs.length - 1, Math.max(0, rank - 1));
  return def.costs[i] as number;
}
