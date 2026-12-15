import type { EventBus } from '../core/EventBus';

/**
 * Counted items (gadget charges such as coffee cups, keys, cash bags). Item ids are free-form
 * strings; publishes `inventoryChanged`. The contents are saved in profile.inventory.
 */
export class Inventory {
  private readonly items = new Map<string, number>();
  private readonly caps = new Map<string, number>();

  constructor(private readonly events: EventBus) {}

  count(itemId: string): number {
    return this.items.get(itemId) ?? 0;
  }

  has(itemId: string, amount = 1): boolean {
    return this.count(itemId) >= amount;
  }

  /** Limits how many of an item can be carried (e.g. coffee cups). */
  setCap(itemId: string, cap: number): void {
    this.caps.set(itemId, cap);
    if (this.count(itemId) > cap) this.set(itemId, cap);
  }

  capOf(itemId: string): number {
    return this.caps.get(itemId) ?? Infinity;
  }

  /** Adds items up to the cap. Returns how many were actually added. */
  add(itemId: string, amount = 1): number {
    if (!(amount > 0)) return 0;
    const before = this.count(itemId);
    const after = Math.min(this.capOf(itemId), before + amount);
    if (after === before) return 0;
    this.items.set(itemId, after);
    this.events.emit('inventoryChanged', { itemId, count: after, delta: after - before });
    return after - before;
  }

  /** Removes items only when enough are present. */
  remove(itemId: string, amount = 1): boolean {
    const before = this.count(itemId);
    if (before < amount) return false;
    this.set(itemId, before - amount);
    return true;
  }

  set(itemId: string, count: number): void {
    const before = this.count(itemId);
    const after = Math.max(0, Math.min(this.capOf(itemId), Math.floor(count)));
    if (after === before) return;
    if (after === 0) this.items.delete(itemId);
    else this.items.set(itemId, after);
    this.events.emit('inventoryChanged', { itemId, count: after, delta: after - before });
  }

  clear(): void {
    for (const id of [...this.items.keys()]) this.set(id, 0);
  }

  toJSON(): Record<string, number> {
    return Object.fromEntries(this.items);
  }

  /** Replaces the contents (save restore) without events. */
  restore(data: Record<string, number> | undefined): void {
    this.items.clear();
    if (!data) return;
    for (const [id, n] of Object.entries(data)) {
      if (typeof n === 'number' && n > 0) this.items.set(id, Math.floor(n));
    }
  }
}
