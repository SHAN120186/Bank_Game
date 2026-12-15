import type { GadgetDefinition, GadgetFailReason, GadgetState, QuickSlot } from '../configs/GadgetDefinition';
import type { GameContext } from '../core/GameContext';
import type { ButtonAction } from '../core/Input';
import { SystemOrder, type GameSystem } from '../core/Systems';
import type { Disposer } from '../core/types';

const SLOT_ACTIONS: Record<QuickSlot, ButtonAction> = { 1: 'slot1', 2: 'slot2', 3: 'slot3', 4: 'slot4' };
const SLOTS: readonly QuickSlot[] = [1, 2, 3, 4];

interface Equipped {
  def: GadgetDefinition;
  state: GadgetState;
  dispose: Disposer | null;
}

/**
 * Quick slots: reads the slot1..slot4 actions, keeps cooldowns/charges/meters, and calls into the
 * gadget definitions from the registry. Gadgets themselves live in `src/player/gadgets/`.
 * Publishes `gadgetUsed` / `gadgetFailed`.
 */
export class GadgetSystem implements GameSystem {
  readonly id = 'gadgets';
  readonly order = SystemOrder.Gadgets;
  private ctx!: GameContext;
  private readonly equipped = new Map<QuickSlot, Equipped>();

  init(ctx: GameContext): void {
    this.ctx = ctx;
    // Default loadout: for every slot the registered gadget with the highest priority.
    for (const slot of SLOTS) {
      const candidates = ctx.registries.gadgets.all().filter((g) => g.slot === slot);
      candidates.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
      const def = candidates[0];
      if (def) this.equip(slot, def.id);
    }
  }

  /** Puts a registered gadget into a slot (replacing what was there). */
  equip(slot: QuickSlot, gadgetId: string): boolean {
    const def = this.ctx.registries.gadgets.get(gadgetId);
    if (!def) return false;
    this.unequip(slot);
    const state: GadgetState = { gadgetId: def.id, slot, cooldownLeft: 0, activeLeft: 0, meter: def.requiresFullMeter ? 0 : 1, data: {} };
    if (def.chargeItem && def.maxCharges !== undefined) this.ctx.player.inventory.setCap(def.chargeItem, def.maxCharges);
    let dispose: Disposer | null = null;
    try {
      dispose = def.init?.(this.ctx, state) ?? null;
    } catch (error) {
      console.error(`[Gadgets] init of "${def.id}" threw`, error);
    }
    this.equipped.set(slot, { def, state, dispose });
    return true;
  }

  unequip(slot: QuickSlot): void {
    const e = this.equipped.get(slot);
    if (!e) return;
    e.dispose?.();
    this.equipped.delete(slot);
  }

  getDefinition(slot: QuickSlot): GadgetDefinition | null {
    return this.equipped.get(slot)?.def ?? null;
  }

  /** Live state of the gadget in a slot (for the quick-slot HUD), null when the slot is empty. */
  getState(slot: QuickSlot): Readonly<GadgetState> | null {
    return this.equipped.get(slot)?.state ?? null;
  }

  /** Charges left for the gadget in a slot; Infinity when it needs none. */
  getCharges(slot: QuickSlot): number {
    const e = this.equipped.get(slot);
    if (!e) return 0;
    return e.def.chargeItem ? this.ctx.player.inventory.count(e.def.chargeItem) : Infinity;
  }

  /** Why the gadget cannot be used right now, or null when it can. */
  whyNot(slot: QuickSlot): GadgetFailReason | null {
    const e = this.equipped.get(slot);
    if (!e) return 'empty';
    if (e.state.cooldownLeft > 0) return 'cooldown';
    if (e.def.chargeItem && this.ctx.player.inventory.count(e.def.chargeItem) <= 0) return 'noCharges';
    if (e.def.requiresFullMeter && e.state.meter < 1) return 'notReady';
    if (e.def.canUse && !e.def.canUse(this.ctx, e.state)) return 'refused';
    return null;
  }

  /** Uses the gadget in a slot. Returns true when it fired. */
  use(slot: QuickSlot): boolean {
    const e = this.equipped.get(slot);
    const reason = this.whyNot(slot);
    if (!e || reason) {
      this.ctx.events.emit('gadgetFailed', { gadgetId: e?.def.id ?? null, slot, reason: reason ?? 'empty' });
      return false;
    }
    let ok: boolean | void;
    try {
      ok = e.def.use(this.ctx, e.state);
    } catch (error) {
      console.error(`[Gadgets] "${e.def.id}".use threw`, error);
      ok = false;
    }
    if (ok === false) {
      this.ctx.events.emit('gadgetFailed', { gadgetId: e.def.id, slot, reason: 'refused' });
      return false;
    }
    if (e.def.chargeItem) this.ctx.player.inventory.remove(e.def.chargeItem, 1);
    if (e.def.requiresFullMeter) e.state.meter = 0;
    e.state.cooldownLeft = e.def.cooldown;
    e.state.activeLeft = e.def.duration ?? 0;
    this.ctx.events.emit('gadgetUsed', { gadgetId: e.def.id, slot });
    return true;
  }

  /** New run: cooldowns cleared, charge items refilled to their initial amount. */
  resetForRun(): void {
    for (const e of this.equipped.values()) {
      e.state.cooldownLeft = 0;
      e.state.activeLeft = 0;
      e.state.meter = e.def.requiresFullMeter ? 0 : 1;
      if (e.def.chargeItem && e.def.initialCharges !== undefined) {
        this.ctx.player.inventory.set(e.def.chargeItem, e.def.initialCharges);
      }
    }
  }

  fixedUpdate(dt: number): void {
    const ctx = this.ctx;
    const canAct = ctx.state.is('ActionMode') && ctx.player.alive;
    for (const slot of SLOTS) {
      const e = this.equipped.get(slot);
      if (e) {
        if (e.state.cooldownLeft > 0) e.state.cooldownLeft = Math.max(0, e.state.cooldownLeft - dt);
        if (e.state.activeLeft > 0) e.state.activeLeft = Math.max(0, e.state.activeLeft - dt);
        try {
          e.def.update?.(ctx, e.state, dt);
        } catch (error) {
          console.error(`[Gadgets] "${e.def.id}".update threw`, error);
        }
      }
      if (canAct && ctx.input.consumePress(SLOT_ACTIONS[slot])) this.use(slot);
    }
  }

  snapshot(): unknown {
    return SLOTS.map((slot) => {
      const e = this.equipped.get(slot);
      if (!e) return { slot, gadgetId: null };
      const charges = this.getCharges(slot);
      return {
        slot,
        gadgetId: e.def.id,
        cooldownLeft: e.state.cooldownLeft,
        activeLeft: e.state.activeLeft,
        meter: e.state.meter,
        charges: Number.isFinite(charges) ? charges : null,
      };
    });
  }

  dispose(): void {
    for (const slot of SLOTS) this.unequip(slot);
  }
}
