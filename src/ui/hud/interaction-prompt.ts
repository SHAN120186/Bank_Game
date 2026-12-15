import type { Interactable } from '../../level/Interactable';
import type { HudWidget, HudWidgetDefinition } from '../UIRoot';

/** "[E] Take a coffee" prompt for the focused interactable, with a bar for hold interactions. */
const interactionPrompt: HudWidgetDefinition = {
  id: 'interaction-prompt',
  priority: -100,
  anchor: 'bottom',
  create(ctx, ui): HudWidget {
    const element = ui.el('div', 'ft-panel ft-prompt');
    element.setAttribute('role', 'status');
    const key = ui.el('span', 'ft-key', 'E');
    const label = ui.el('span', 'ft-prompt-label');
    const hold = ui.el('span', 'ft-prompt-hold');
    const holdFill = ui.el('i');
    hold.append(holdFill);
    element.append(key, label, hold);
    element.style.visibility = 'hidden';

    let shown: Interactable | null = null;
    let shownKey = '';
    let lastProgress = -1;
    let lastDevice = '';

    const keyLabel = (): string => {
      const device = ctx.input.lastDevice;
      return device === 'gamepad' ? 'B' : device === 'touch' ? ctx.loc.t('hud.touch.use') : 'E';
    };

    return {
      element,
      update(): void {
        const focus = ctx.interaction.focus;
        if (focus !== shown || (focus && focus.promptKey !== shownKey)) {
          shown = focus;
          shownKey = focus?.promptKey ?? '';
          element.style.visibility = focus ? 'visible' : 'hidden';
          if (focus) {
            ui.text(label, focus.promptKey, focus.promptParams);
            hold.hidden = focus.holdTime <= 0;
          }
        }
        const device = ctx.input.lastDevice;
        if (device !== lastDevice) {
          lastDevice = device;
          key.textContent = keyLabel();
        }
        if (focus && focus.holdTime > 0) {
          const p = Math.round(ctx.interaction.holdProgress * 100) / 100;
          if (p !== lastProgress) {
            lastProgress = p;
            holdFill.style.transform = `scaleX(${p})`;
          }
        }
      },
      onLanguageChanged(): void {
        key.textContent = keyLabel();
      },
    };
  },
};

export default interactionPrompt;
