import { DEFAULT_COFFEE_CAP, ITEM_COFFEE } from '../../configs/items';
import { SimpleInteractable, type InteractableKindDefinition } from '../Interactable';

export interface CoffeeMachineParams {
  /** Cups handed out per use; default: fill up to the carry limit. */
  cups?: number;
  /** Stamina restored on use. Default 30. */
  stamina?: number;
}

/**
 * Coffee machine: refills the coffee cups the hero carries (the charges of the coffee gadget) and
 * restores some stamina. Available whenever the hero has room for another cup.
 */
const coffeeMachine: InteractableKindDefinition = {
  id: 'coffee-machine',
  create(placement) {
    const params = (placement.params ?? {}) as CoffeeMachineParams;
    const cap = (ctx: Parameters<InteractableKindDefinition['create']>[1]): number => {
      const c = ctx.player.inventory.capOf(ITEM_COFFEE);
      return Number.isFinite(c) ? c : DEFAULT_COFFEE_CAP;
    };
    return new SimpleInteractable(
      { ...placement, y: placement.y ?? 1.3 },
      (ctx) => {
        const inv = ctx.player.inventory;
        const room = Math.max(0, cap(ctx) - inv.count(ITEM_COFFEE));
        inv.add(ITEM_COFFEE, Math.min(room, params.cups ?? room));
        ctx.player.stats.restoreStamina(params.stamina ?? 30);
        ctx.services.audio.play('pickup.coffee');
      },
      {
        promptKey: 'interact.coffee',
        range: 1.9,
        holdTime: 0.6,
        canInteract: (ctx) => ctx.player.inventory.count(ITEM_COFFEE) < cap(ctx),
      },
    );
  },
};

export default coffeeMachine;
