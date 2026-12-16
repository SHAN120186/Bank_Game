import type { KeyboardMouseSource } from '../../core/input/KeyboardMouseSource';
import { LANGS, type Lang } from '../../core/types';
import type { UIScreen, UIScreenDefinition } from '../UIRoot';

/**
 * Plain main menu: title, Play (a new shift), Continue (the saved shift), language switch. A richer menu replaces it by registering a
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
      // Inside the click: the audio context may start here, and so may pointer lock (a refusal is swallowed).
      ctx.services.audio.unlock();
      if (ctx.settings.get('pointerLock')) ctx.input.getSource<KeyboardMouseSource>('keyboard-mouse')?.requestPointerLock();
      ctx.services.flow.startShift();
    });
    play.dataset.autofocus = '';
    play.dataset.action = 'play';
    // Shown only while the save holds a run to resume (flow.canContinue).
    const resume = ui.button(
      'menu.continueShift',
      () => {
        ctx.services.audio.unlock();
        if (ctx.settings.get('pointerLock')) ctx.input.getSource<KeyboardMouseSource>('keyboard-mouse')?.requestPointerLock();
        ctx.services.flow.continueShift();
      },
      'ft-btn ft-btn-secondary',
    );
    resume.dataset.action = 'continue';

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
    const hint = ui.el('p', 'ft-hint');

    element.append(title, subtitle, play, resume, langRow, hint);

    let hintDevice = '';
    const refresh = (): void => {
      for (const [lang, b] of langButtons) b.setAttribute('aria-pressed', String(lang === ctx.loc.lang));
      resume.hidden = !ctx.services.flow.canContinue;
      // A phone player is told about the stick and the buttons, not about WASD.
      const device = ctx.input.lastDevice === 'touch' ? 'touch' : 'keys';
      if (device !== hintDevice) {
        hintDevice = device;
        hint.dataset.device = device;
        ui.text(hint, device === 'touch' ? 'menu.touchHint' : 'menu.controlsHint');
      }
    };
    refresh();
    const offDevice = ctx.events.on('inputDeviceChanged', refresh);
    // A save taken over from the platform's cloud copy may bring a run to continue.
    const offSave = ctx.events.on('saveAdopted', refresh);
    return {
      element,
      onShow: refresh,
      onLanguageChanged: refresh,
      dispose: () => {
        offDevice();
        offSave();
      },
    };
  },
};

export default mainMenu;
