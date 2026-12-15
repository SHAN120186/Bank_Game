import { LANGS, type Lang } from '../../core/types';
import type { UIScreen, UIScreenDefinition } from '../UIRoot';

/**
 * Plain main menu: title, Play, language switch. A richer menu replaces it by registering a
 * screen with the same id ('main-menu') and the default priority.
 */
const mainMenu: UIScreenDefinition = {
  id: 'main-menu',
  priority: -100,
  states: ['MainMenu'],
  create(ctx, ui): UIScreen {
    const element = ui.el('section', 'ft-screen ft-main-menu');
    element.setAttribute('role', 'dialog');

    const title = ui.el('h1', 'ft-title');
    title.append(ui.el('span', undefined, 'Free '), ui.el('em', undefined, 'Teller'));
    const subtitle = ui.text(ui.el('p', 'ft-subtitle'), 'menu.subtitle');

    const play = ui.button('menu.play', () => {
      // Inside the click: the audio context may start here.
      ctx.services.audio.unlock();
      ctx.game.startRun({ newGame: true });
    });
    play.dataset.autofocus = '';
    play.dataset.action = 'play';

    const langRow = ui.el('div', 'ft-row');
    langRow.setAttribute('role', 'group');
    ui.text(langRow, 'menu.language', undefined, 'aria-label');
    const langButtons = new Map<Lang, HTMLButtonElement>();
    for (const lang of LANGS) {
      const b = ui.button(`common.lang.${lang}`, () => ctx.settings.set('lang', lang), 'ft-btn ft-btn-secondary ft-btn-small');
      b.dataset.lang = lang;
      b.lang = lang;
      langButtons.set(lang, b);
      langRow.append(b);
    }
    const hint = ui.text(ui.el('p', 'ft-hint'), 'menu.controlsHint');

    element.append(title, subtitle, play, langRow, hint);

    const refresh = (): void => {
      for (const [lang, b] of langButtons) b.setAttribute('aria-pressed', String(lang === ctx.loc.lang));
    };
    refresh();
    return { element, onShow: refresh, onLanguageChanged: refresh };
  },
};

export default mainMenu;
