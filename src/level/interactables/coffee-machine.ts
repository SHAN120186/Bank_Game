import { DEFAULT_COFFEE_CAP, ITEM_COFFEE } from '../../configs/items';
import type { GameContext } from '../../core/GameContext';
import { SimpleInteractable, type InteractableKindDefinition } from '../Interactable';

export interface CoffeeMachineParams {
  /** Cups handed out per use; default: fill up to the carry limit. */
  cups?: number;
  /** Stamina restored on use. Default balance.coffeeMachineStamina. */
  stamina?: number;
}

/**
 * Coffee machine: refills the coffee cups the hero carries (the charges of the coffee gadget) and
 * restores some stamina. Available whenever the hero has room for another cup.
 */
const coffeeMachine: InteractableKindDefinition = {
  id: 'coffee-machine',
  // The foundation's plain version: a file with the same id and the default priority replaces it.
  priority: -100,
  create(placement, ctx) {
    const balance = ctx.config.balance;
    const params = (placement.params ?? {}) as CoffeeMachineParams;
    const cap = (ctx: GameContext): number => {
      const c = ctx.player.inventory.capOf(ITEM_COFFEE);
      return Number.isFinite(c) ? c : DEFAULT_COFFEE_CAP;
    };
    return new SimpleInteractable(
      { ...placement, y: placement.y ?? 1.3 },
      (ctx) => {
        const inv = ctx.player.inventory;
        const room = Math.max(0, cap(ctx) - inv.count(ITEM_COFFEE));
        const before = inv.count(ITEM_COFFEE);
        inv.add(ITEM_COFFEE, Math.min(room, params.cups ?? room));
        ctx.player.stats.restoreStamina(params.stamina ?? ctx.config.balance.coffeeMachineStamina);
        ctx.services.audio.play('pickup.coffee');
        ctx.events.emit('pickupCollected', {
          kind: placement.kind,
          id: placement.id,
          itemId: ITEM_COFFEE,
          amount: inv.count(ITEM_COFFEE) - before,
          x: placement.x,
          z: placement.z,
        });
      },
      {
        promptKey: 'interact.coffee',
        range: balance.coffeeMachineRange,
        holdTime: balance.coffeeMachineHold,
        canInteract: (ctx) => ctx.player.inventory.count(ITEM_COFFEE) < cap(ctx),
      },
    );
  },
};

export default coffeeMachine;
