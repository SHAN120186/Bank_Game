import type { FloorStats, FlowScreenPayload } from '../../core/contracts';
import type { GameContext } from '../../core/GameContext';
import type { UIRoot } from '../UIRoot';

export interface StatsList {
  readonly element: HTMLElement;
  /** Fills the list from a flow payload (or, without one, from the score manager). */
  show(payload: unknown): void;
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The plain results list of the stand-in end screens (game over, floor summary): the numbers of
 * FloorStats, one per line. `full` adds what the floor earned (XP, currency, karma, day).
 */
export function createStatsList(ctx: GameContext, ui: UIRoot, full: boolean): StatsList {
  const element = ui.el('ul', 'ft-panel ft-stats');
  const line = (name: string): HTMLElement => {
    const li = ui.el('li');
    li.dataset.stat = name;
    element.append(li);
    return li;
  };
  const day = full ? line('day') : null;
  const time = line('time');
  const defeated = line('defeated');
  const combo = line('maxCombo');
  const damage = line('damageTaken');
  const score = line('score');
  const xp = full ? line('xp') : null;
  const currency = full ? line('currency') : null;
  const karma = full ? line('karma') : null;
  return {
    element,
    show(payload): void {
      const p = (payload ?? {}) as Partial<FlowScreenPayload>;
      const stats: FloorStats = p.stats ?? ctx.services.score.floorStats;
      if (day) ui.text(day, 'combat.stats.day', { day: p.day ?? ctx.run.day });
      ui.text(time, 'combat.stats.time', { time: clock(stats.time) });
      ui.text(defeated, 'combat.stats.defeated', { count: stats.enemiesDefeated });
      ui.text(combo, 'combat.stats.maxCombo', { count: stats.maxCombo });
      ui.text(damage, 'combat.stats.damageTaken', { amount: Math.round(stats.damageTaken) });
      ui.text(score, 'combat.stats.score', { score: stats.score });
      if (xp) ui.text(xp, 'combat.stats.xp', { xp: stats.xp });
      if (currency) ui.text(currency, 'combat.stats.currency', { amount: stats.currency });
      if (karma) ui.text(karma, 'combat.stats.karma', { karma: ctx.run.karmaMultiplier.toFixed(1) });
    },
  };
}
