import type { Disposer } from '../../core/types';
import type { HudWidget, HudWidgetDefinition } from '../UIRoot';

/**
 * Plain fight messages at the top of the screen: "Wave 2 of 3" with the wave's own line, "Wave
 * cleared", how many Auditors are left, and the "Floor cleared" message that stays until the hero
 * leaves. A stand-in for the real event feed: replace it by registering a widget with this id.
 */
/** How long the wave announcement stays: long enough to read two short lines, no longer. */
const WAVE_SECONDS = 2.4;
const WAVE_CLEARED_SECONDS = 2;

const flowBanner: HudWidgetDefinition = {
  id: 'flow-banner',
  priority: -100,
  anchor: 'top',
  modes: ['action'],
  create(ctx, ui): HudWidget {
    const element = ui.el('div', 'ft-banner-wrap');
    const banner = ui.el('div', 'ft-panel ft-banner');
    banner.setAttribute('role', 'status');
    const title = ui.el('div', 'ft-banner-title');
    const text = ui.el('div', 'ft-banner-text');
    banner.append(title, text);
    const status = ui.el('div', 'ft-wave-status');
    element.append(banner, status);
    banner.hidden = true;
    status.hidden = true;

    let timeLeft = 0;
    let sticky = false;
    let lastRemaining = -1;

    const show = (kind: string, titleKey: string, params: Record<string, string | number> | undefined, textKey: string | null, seconds: number): void => {
      ui.text(title, titleKey, params);
      text.hidden = textKey === null;
      if (textKey !== null) ui.text(text, textKey);
      banner.hidden = false;
      banner.dataset.kind = kind;
      banner.classList.toggle('is-cleared', kind === 'floorCleared');
      sticky = seconds <= 0;
      timeLeft = seconds;
    };
    const hide = (): void => {
      banner.hidden = true;
      sticky = false;
      timeLeft = 0;
    };

    const off: Disposer[] = [
      ctx.events.on('waveStarted', ({ waveId, index, total }) => {
        const key = ctx.services.waves.waves.find((w) => w.id === waveId)?.announceKey ?? null;
        show('wave', 'combat.wave', { index: index + 1, total }, key && ctx.loc.has(key) ? key : null, WAVE_SECONDS);
      }),
      ctx.events.on('waveCleared', ({ index, total }) => {
        if (index + 1 < total) show('waveCleared', 'combat.waveCleared', undefined, null, WAVE_CLEARED_SECONDS);
      }),
      ctx.events.on('floorCleared', () => show('floorCleared', 'combat.floorCleared.title', undefined, 'combat.floorCleared.text', 0)),
      ctx.events.on('playerDefeated', () => show('defeated', 'combat.knockedOut', undefined, null, 0)),
      ctx.events.on('runStarted', hide),
      ctx.events.on('playerRespawned', hide),
    ];

    return {
      element,
      update(frameDt): void {
        if (!banner.hidden && !sticky) {
          timeLeft -= frameDt;
          if (timeLeft <= 0) hide();
        }
        const waves = ctx.services.waves;
        const remaining = waves.active && waves.remaining > 0 ? waves.remaining : -1;
        if (remaining !== lastRemaining) {
          lastRemaining = remaining;
          status.hidden = remaining < 0;
          if (remaining >= 0) ui.text(status, 'combat.enemiesLeft', { count: remaining });
        }
      },
      dispose(): void {
        for (const d of off) d();
      },
    };
  },
};

export default flowBanner;
