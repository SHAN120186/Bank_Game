import type { GameState } from '../../core/GameStateManager';
import type { UIScreen, UIScreenDefinition } from '../UIRoot';
import { createStatsList } from './_statsList';

/**
 * Bare screens for the states that do not have a real screen yet, so that no state is a dead
 * end. Each one is replaced by registering a screen with the same id (default priority).
 */
function placeholder(id: string, state: GameState, titleKey: string, textKey: string, primary: 'restart' | 'continue', withStats = false): UIScreenDefinition {
  return {
    id,
    priority: -100,
    states: [state],
    create(ctx, ui): UIScreen {
      const element = ui.el('section', `ft-screen ft-${id}`);
      element.setAttribute('role', 'dialog');
      const heading = ui.text(ui.el('h2', 'ft-heading'), titleKey);
      const text = ui.text(ui.el('p', 'ft-subtitle'), textKey);
      // Every button goes through the flow director, so a different flow needs no change here.
      // "Continue" leaves the screen the way the director decides (summary -> hub -> next floor).
      const main = ui.button(primary === 'restart' ? 'menu.restart' : 'common.continue', () => {
        if (primary === 'restart') ctx.services.flow.restartFloor();
        else ctx.services.flow.advance();
      });
      main.dataset.autofocus = '';
      main.dataset.action = primary;
      const toMenu = ui.button('menu.toMenu', () => ctx.services.flow.returnToMenu(), 'ft-btn ft-btn-secondary');
      toMenu.dataset.action = 'menu';
      const column = ui.el('div', 'ft-column');
      column.append(main, toMenu);
      const stats = withStats ? createStatsList(ctx, ui, true) : null;
      if (stats) element.append(heading, text, stats.element, column);
      else element.append(heading, text, column);
      return { element, onShow: (payload) => stats?.show(payload) };
    },
  };
}

export default [
  placeholder('victory', 'Victory', 'menu.victory.title', 'menu.victory.text', 'restart'),
  placeholder('mission-summary', 'MissionSummary', 'menu.summary.title', 'menu.summary.text', 'continue', true),
  placeholder('upgrade-hub', 'UpgradeHub', 'menu.hub.title', 'menu.hub.text', 'continue'),
] satisfies UIScreenDefinition[];
