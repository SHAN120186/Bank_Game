import type { UIScreen, UIScreenDefinition } from '../UIRoot';
import { createStatsList } from './_statsList';

/**
 * Game over: the hero was knocked out. "Restart" rebuilds the floor through the flow director;
 * the numbers of the attempt are listed underneath. A stand-in for the real screen: replace it
 * by registering a screen with this id (default priority).
 */
const gameOver: UIScreenDefinition = {
  id: 'game-over',
  priority: -100,
  states: ['GameOver'],
  create(ctx, ui): UIScreen {
    const element = ui.el('section', 'ft-screen ft-game-over');
    element.setAttribute('role', 'dialog');
    const heading = ui.text(ui.el('h2', 'ft-heading'), 'menu.gameOver.title');
    const text = ui.text(ui.el('p', 'ft-subtitle'), 'menu.gameOver.text');

    const stats = createStatsList(ctx, ui, false);

    const restart = ui.button('menu.restart', () => ctx.services.flow.restartFloor());
    restart.dataset.autofocus = '';
    restart.dataset.action = 'restart';
    const toMenu = ui.button('menu.toMenu', () => ctx.services.flow.returnToMenu(), 'ft-btn ft-btn-secondary');
    toMenu.dataset.action = 'menu';
    const column = ui.el('div', 'ft-column');
    column.append(restart, toMenu);
    element.append(heading, text, stats.element, column);

    return { element, onShow: (payload) => stats.show(payload) };
  },
};

export default gameOver;
