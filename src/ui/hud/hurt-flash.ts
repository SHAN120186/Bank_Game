import type { Disposer } from '../../core/types';
import type { HudWidget, HudWidgetDefinition } from '../UIRoot';

/**
 * A short red vignette when the hero is hit (the hit itself also flashes the hero's body). Toned
 * down by the "reduce flashing" setting. A stand-in for the real hit feedback.
 */
const hurtFlash: HudWidgetDefinition = {
  id: 'hurt-flash',
  priority: -100,
  anchor: 'full',
  modes: ['action', 'routine'],
  create(ctx, ui): HudWidget {
    const element = ui.el('div', 'ft-hurt');
    element.setAttribute('aria-hidden', 'true');
    let level = 0;
    let shown = 0;
    const off: Disposer[] = [
      ctx.events.on('playerDamaged', ({ applied }) => {
        const strength = Math.min(1, 0.45 + applied / 40);
        level = Math.max(level, ctx.settings.get('reduceFlashing') ? strength * 0.35 : strength);
      }),
      ctx.events.on('runStarted', () => {
        level = 0;
      }),
    ];
    return {
      element,
      update(frameDt): void {
        if (level > 0) level = Math.max(0, level - frameDt * 2.6);
        const next = Math.round(level * 40) / 40;
        if (next !== shown) {
          shown = next;
          element.style.opacity = String(next);
        }
      },
      dispose(): void {
        for (const d of off) d();
      },
    };
  },
};

export default hurtFlash;
