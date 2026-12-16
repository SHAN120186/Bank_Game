import { NullPlayerCombat, NullVisorSystem } from '../core/contracts';
import type { GamePlugin } from '../core/Systems';
import { PlayerCombat } from './PlayerCombat';
import { VisorSystem } from './VisorSystem';

/** Gives the hero his real combat and visor logic (Player steps both inside its own update). */
export default {
  id: 'combat',
  order: 10,
  install(ctx) {
    const combat = new PlayerCombat(ctx);
    const visor = new VisorSystem(ctx);
    ctx.player.combat = combat;
    ctx.player.visor = visor;
    ctx.debug.snapshotProviders.set('combat', () => combat.snapshot());
    ctx.debug.snapshotProviders.set('visor', () => visor.snapshot());
    return () => {
      ctx.debug.snapshotProviders.delete('combat');
      ctx.debug.snapshotProviders.delete('visor');
      combat.dispose();
      visor.dispose();
      ctx.player.combat = new NullPlayerCombat();
      ctx.player.visor = new NullVisorSystem();
    };
  },
} satisfies GamePlugin;
