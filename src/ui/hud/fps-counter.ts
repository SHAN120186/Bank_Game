import type { HudWidget, HudWidgetDefinition } from '../UIRoot';

/** Frames per second, shown when the `showFps` setting is on. */
const fpsCounter: HudWidgetDefinition = {
  id: 'fps-counter',
  priority: -100,
  anchor: 'top-right',
  visibleWhen: (ctx) => ctx.settings.get('showFps'),
  create(_ctx, ui): HudWidget {
    const element = ui.el('div', 'ft-fps');
    let frames = 0;
    let time = 0;
    let shown = -1;
    return {
      element,
      update(frameDt): void {
        frames++;
        time += frameDt;
        if (time < 0.5) return;
        const fps = Math.round(frames / time);
        frames = 0;
        time = 0;
        if (fps === shown) return;
        shown = fps;
        ui.text(element, 'combat.fps', { fps });
      },
    };
  },
};

export default fpsCounter;
