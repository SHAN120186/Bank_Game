import type { IAttackTokens } from '../core/contracts';

/**
 * The attack-token pool: at most `capacity` tokens are out at any time, so only a couple of
 * enemies swing at the hero at once and the rest hang back and circle. An enemy asks for tokens
 * before its wind-up and gives them back when the attack ends, is interrupted, or it goes down.
 *
 * Deterministic and allocation-free in use: holders are kept in two parallel arrays.
 */
export class AttackTokenPool implements IAttackTokens {
  private readonly owners: number[] = [];
  private readonly costs: number[] = [];
  private used = 0;

  constructor(public capacity: number) {}

  get inUse(): number {
    return this.used;
  }

  get available(): number {
    return Math.max(0, this.capacity - this.used);
  }

  request(ownerId: number, cost = 1): boolean {
    if (cost <= 0) return true;
    const i = this.owners.indexOf(ownerId);
    if (i >= 0) return true;
    if (this.used + cost > this.capacity) return false;
    this.owners.push(ownerId);
    this.costs.push(cost);
    this.used += cost;
    return true;
  }

  release(ownerId: number): void {
    const i = this.owners.indexOf(ownerId);
    if (i < 0) return;
    this.used -= this.costs[i] as number;
    this.owners.splice(i, 1);
    this.costs.splice(i, 1);
  }

  holds(ownerId: number): boolean {
    return this.owners.includes(ownerId);
  }

  /** Ids of the current holders (for the debug snapshot). */
  holders(): number[] {
    return this.owners.slice();
  }

  clear(): void {
    this.owners.length = 0;
    this.costs.length = 0;
    this.used = 0;
  }
}
