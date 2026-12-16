import type { GamePlugin } from '../core/Systems';
import { ScoreManager } from './ScoreManager';

/** Installs the score manager (score, XP, karma, currency, floor statistics). */
export default {
  id: 'score',
  order: 39,
  install(ctx) {
    const score = new ScoreManager(ctx);
    ctx.services.provide('score', score);
    ctx.debug.snapshotProviders.set('score', () => score.snapshot());
    return () => {
      ctx.debug.snapshotProviders.delete('score');
      score.dispose();
    };
  },
} satisfies GamePlugin;
