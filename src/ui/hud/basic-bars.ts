import type { HudWidget, HudWidgetDefinition } from '../UIRoot';

/**
 * Plain HUD: health, stamina and visor energy bars plus the level. Each bar carries a text label
 * and a number, so the information never depends on colour alone. Replace it by registering a
 * widget with the id 'basic-bars'.
 */
const basicBars: HudWidgetDefinition = {
  id: 'basic-bars',
  priority: -100,
  anchor: 'top-left',
  create(ctx, ui): HudWidget {
    const element = ui.el('div', 'ft-panel ft-bars');
    const level = ui.el('div', 'ft-level');

    const makeBar = (kind: 'health' | 'stamina' | 'visor'): { fill: HTMLElement; value: HTMLElement; row: HTMLElement } => {
      const row = ui.el('div', `ft-bar ft-bar-${kind}`);
      row.setAttribute('role', 'meter');
      ui.text(row, `hud.${kind}`, undefined, 'aria-label');
      const label = ui.text(ui.el('span', 'ft-bar-label'), `hud.short.${kind}`);
      const track = ui.el('div', 'ft-bar-track');
      const fill = ui.el('div', 'ft-bar-fill');
      track.append(fill);
      const value = ui.el('span', 'ft-bar-value', '0');
      row.append(label, track, value);
      return { fill, value, row };
    };
    const health = makeBar('health');
    const stamina = makeBar('stamina');
    const visor = makeBar('visor');
    element.append(level, health.row, stamina.row, visor.row);

    // Only touch the DOM when a shown value actually changes.
    const last = { hp: -1, hpMax: -1, st: -1, stMax: -1, vi: -1, viMax: -1, level: -1 };
    const setBar = (bar: { fill: HTMLElement; value: HTMLElement; row: HTMLElement }, value: number, max: number): void => {
      const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
      bar.fill.style.transform = `scaleX(${ratio.toFixed(3)})`;
      bar.value.textContent = String(Math.round(value));
      bar.row.setAttribute('aria-valuenow', String(Math.round(value)));
      bar.row.setAttribute('aria-valuemax', String(Math.round(max)));
    };
    const refreshLevel = (): void => {
      ui.text(level, 'hud.level', { level: ctx.player.stats.level });
    };

    return {
      element,
      update(): void {
        const s = ctx.player.stats;
        const hp = Math.round(s.health * 2) / 2;
        const st = Math.round(s.stamina * 2) / 2;
        const vi = Math.round(s.visorEnergy * 2) / 2;
        if (hp !== last.hp || s.maxHealth !== last.hpMax) {
          last.hp = hp;
          last.hpMax = s.maxHealth;
          setBar(health, s.health, s.maxHealth);
        }
        if (st !== last.st || s.maxStamina !== last.stMax) {
          last.st = st;
          last.stMax = s.maxStamina;
          setBar(stamina, s.stamina, s.maxStamina);
        }
        if (vi !== last.vi || s.maxVisorEnergy !== last.viMax) {
          last.vi = vi;
          last.viMax = s.maxVisorEnergy;
          setBar(visor, s.visorEnergy, s.maxVisorEnergy);
        }
        if (s.level !== last.level) {
          last.level = s.level;
          refreshLevel();
        }
      },
    };
  },
};

export default basicBars;
