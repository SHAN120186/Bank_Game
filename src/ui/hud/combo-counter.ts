import type { HudWidget, HudWidgetDefinition } from '../UIRoot';

/**
 * The combo number ("x12") with the time left before it resets. Shown from the second hit on,
 * and only through the visor: with the visor off the HUD is three bars and the quick slots.
 * A stand-in for the real combo display: replace it by registering a widget with this id.
 */
const comboCounter: HudWidgetDefinition = {
  id: 'combo-counter',
  priority: -100,
  anchor: 'right',
  modes: ['action'],
  visorOnly: true,
  create(ctx, ui): HudWidget {
    const element = ui.el('div', 'ft-combo');
    element.setAttribute('role', 'status');
    const count = ui.el('div', 'ft-combo-count');
    const label = ui.text(ui.el('div', 'ft-combo-label'), 'combat.combo');
    const timer = ui.el('div', 'ft-combo-timer');
    const timerFill = ui.el('i');
    timer.append(timerFill);
    element.append(count, label, timer);
    element.style.visibility = 'hidden';

    let shown = -1;
    let lastFill = -1;
    let bump = 0;
    return {
      element,
      update(frameDt): void {
        const combat = ctx.player.combat;
        const n = combat.comboCount;
        if (n !== shown) {
          if (n > shown && n >= 2) {
            bump = 0.16;
            element.classList.add('is-bump');
          }
          shown = n;
          element.style.visibility = n >= 2 ? 'visible' : 'hidden';
          element.dataset.combo = String(n);
          if (n >= 2) ui.text(count, 'combat.comboCount', { count: n });
        }
        if (bump > 0) {
          bump -= frameDt;
          if (bump <= 0) element.classList.remove('is-bump');
        }
        if (n >= 2) {
          const total = ctx.player.stats.get('comboResetTime');
          const fill = total > 0 ? Math.round(Math.max(0, Math.min(1, combat.comboTimeLeft / total)) * 50) / 50 : 0;
          if (fill !== lastFill) {
            lastFill = fill;
            timerFill.style.transform = `scaleX(${fill})`;
          }
        }
      },
    };
  },
};

export default comboCounter;
