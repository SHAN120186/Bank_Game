import aiPlugin from '../../src/ai/ai.plugin';
import type { QuickSlot } from '../../src/configs/GadgetDefinition';
import type { GameContext } from '../../src/core/GameContext';
import type { GamePlugin } from '../../src/core/Systems';
import flowPlugin from '../../src/flow/flow.plugin';
import scorePlugin from '../../src/flow/score.plugin';
import wavesPlugin from '../../src/level/waves.plugin';
import combatPlugin from '../../src/player/combat.plugin';

/**
 * The plugins the foundation tests run with, named one by one. Tests never rely on `*.plugin.ts`
 * auto-discovery: a plugin another module adds later (a different flow director, real audio,
 * real VFX) must not change what these tests see. Use it with `noAutoPlugins: true`.
 */
export const FOUNDATION_PLUGINS: GamePlugin[] = [combatPlugin, aiPlugin, wavesPlugin, scorePlugin, flowPlugin];

/** The content the foundation tests are written against. */
export const FOUNDATION_FLOORS: readonly string[] = ['lobby'];
export const FOUNDATION_ENEMY_TYPES: readonly string[] = ['thug'];
export const FOUNDATION_INTERACTABLES: readonly string[] = ['coffee-machine', 'exit-lift'];

/**
 * Takes everything out of a game's registries that the foundation did not ship: floors other than
 * the lobby, enemy types other than the thug, interactable kinds other than the coffee machine and
 * the lift, every gadget and upgrade. Registries are filled by auto-discovery, so without this a
 * floor, an enemy type, a pick-up or a gadget that another module adds later would change the play
 * order, the lobby's waves, what lies around the lobby and the hero's loadout under these tests.
 * A test that needs more registers its own stand-ins afterwards.
 *
 * Call it between `new Game(...)` and `game.boot()`: boot builds the first floor for the menu
 * backdrop and plans its waves from the registries as they are at that moment.
 */
export function pinFoundationContent(ctx: GameContext): void {
  const { floors, enemies, interactables, gadgets, upgrades } = ctx.registries;
  for (const id of floors.ids()) if (!FOUNDATION_FLOORS.includes(id)) floors.unregister(id);
  for (const id of enemies.ids()) if (!FOUNDATION_ENEMY_TYPES.includes(id)) enemies.unregister(id);
  for (const id of interactables.ids()) if (!FOUNDATION_INTERACTABLES.includes(id)) interactables.unregister(id);
  for (const slot of [1, 2, 3, 4] as QuickSlot[]) ctx.gadgets.unequip(slot);
  for (const id of gadgets.ids()) gadgets.unregister(id);
  for (const id of upgrades.ids()) upgrades.unregister(id);
}
