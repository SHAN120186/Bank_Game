import type { UIScreen, UIScreenDefinition } from '../UIRoot';

/** Plain pause screen. Replace it by registering a screen with the id 'pause'. */
const pause: UIScreenDefinition = {
  id: 'pause',
  priority: -100,
  states: ['Paused'],
  create(ctx, ui): UIScreen {
    const element = ui.el('section', 'ft-screen ft-pause');
    element.setAttribute('role', 'dialog');
    const heading = ui.text(ui.el('h2', 'ft-heading'), 'menu.paused');
    const resume = ui.button('menu.resume', () => ctx.state.resume());
    resume.dataset.autofocus = '';
    resume.dataset.action = 'resume';
    const toMenu = ui.button('menu.toMenu', () => ctx.services.flow.returnToMenu(), 'ft-btn ft-btn-secondary');
    toMenu.dataset.action = 'menu';
    const column = ui.el('div', 'ft-column');
    column.append(resume, toMenu);
    element.append(heading, column);
    return { element };
  },
};

export default pause;
