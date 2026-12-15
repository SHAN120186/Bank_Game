import type { ButtonAction } from '../../core/Input';
import type { TouchSource } from '../../core/input/TouchSource';
import type { HudWidget, HudWidgetDefinition } from '../UIRoot';

const BUTTONS: ReadonlyArray<{ action: ButtonAction; labelKey: string }> = [
  { action: 'visor', labelKey: 'hud.touch.visor' },
  { action: 'attackHeavy', labelKey: 'hud.touch.heavy' },
  { action: 'interact', labelKey: 'hud.touch.use' },
  { action: 'sprint', labelKey: 'hud.touch.sprint' },
  { action: 'attackLight', labelKey: 'hud.touch.light' },
  { action: 'dash', labelKey: 'hud.touch.dash' },
];

/**
 * On-screen controls for touch devices: the floating stick drawn where the left thumb lands, and
 * action buttons under the right thumb. Shown only while touch is the active input device.
 */
const touchControls: HudWidgetDefinition = {
  id: 'touch-controls',
  priority: -100,
  anchor: 'full',
  visibleWhen: (ctx) => ctx.input.lastDevice === 'touch',
  create(ctx, ui): HudWidget {
    const element = ui.el('div', 'ft-touch');
    const stick = ui.el('div', 'ft-touch-stick');
    const knob = ui.el('i');
    stick.append(knob);
    stick.hidden = true;

    const source = (): TouchSource | undefined => ctx.input.getSource<TouchSource>('touch');
    const grid = ui.el('div', 'ft-touch-buttons');
    for (const { action, labelKey } of BUTTONS) {
      const b = ui.el('button', 'ft-touch-btn');
      b.type = 'button';
      ui.text(b, labelKey);
      const set = (down: boolean) => (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        b.classList.toggle('is-down', down);
        source()?.setButton(action, down);
      };
      b.addEventListener('touchstart', set(true), { passive: false });
      b.addEventListener('touchend', set(false), { passive: false });
      b.addEventListener('touchcancel', set(false), { passive: false });
      grid.append(b);
    }
    const pause = ui.button('hud.touch.pause', () => ctx.state.togglePause(), 'ft-btn ft-btn-secondary ft-btn-small ft-touch-pause');
    element.append(stick, grid, pause);

    return {
      element,
      update(): void {
        const s = source()?.stick;
        if (!s || !s.active) {
          if (!stick.hidden) stick.hidden = true;
          return;
        }
        if (stick.hidden) stick.hidden = false;
        stick.style.left = `${s.originX}px`;
        stick.style.top = `${s.originY}px`;
        knob.style.transform = `translate(${(s.x * 40).toFixed(1)}px, ${(-s.y * 40).toFixed(1)}px)`;
      },
    };
  },
};

export default touchControls;
