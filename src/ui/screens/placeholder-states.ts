import type { GameState } from '../../core/GameStateManager';
import type { UIScreen, UIScreenDefinition } from '../UIRoot';

/**
 * Bare screens for the states that do not have a real screen yet, so that no state is a dead
 * end. Each one is replaced by registering a screen with the same id (default priority).
 */
function placeholder(id: string, state: GameState, titleKey: string, textKey: string, primary: 'restart' | 'continue'): UIScreenDefinition {
  return {
    id,
    priority: -100,
    states: [state],
    create(ctx, ui): UIScreen {
      const element = ui.el('section', `ft-screen ft-${id}`);
      element.setAttribute('role', 'dialog');
      const heading = ui.text(ui.el('h2', 'ft-heading'), titleKey);
      const text = ui.text(ui.el('p', 'ft-subtitle'), textKey);
      const main =
        primary === 'restart'
          ? ui.button('menu.restart', () => ctx.game.startRun({ floorId: ctx.run.floorId ?? undefined }))
          : ui.button('common.continue', () => ctx.game.startRun({ floorId: ctx.run.floorId ?? undefined }));
      main.dataset.autofocus = '';
      main.dataset.action = primary;
      const toMenu = ui.button('menu.toMenu', () => ctx.game.returnToMenu(), 'ft-btn ft-btn-secondary');
      toMenu.dataset.action = 'menu';
      const column = ui.el('div', 'ft-column');
      column.append(main, toMenu);
      element.append(heading, text, column);
      return { element };
    },
  };
}

export default [
  placeholder('game-over', 'GameOver', 'menu.gameOver.title', 'menu.gameOver.text', 'restart'),
  placeholder('victory', 'Victory', 'menu.victory.title', 'menu.victory.text', 'restart'),
  placeholder('mission-summary', 'MissionSummary', 'menu.summary.title', 'menu.summary.text', 'continue'),
  placeholder('upgrade-hub', 'UpgradeHub', 'menu.hub.title', 'menu.hub.text', 'continue'),
] satisfies UIScreenDefinition[];
