import { describe, expect, it, vi } from 'vitest';
import { installDebugApi } from '../../src/core/DebugApi';
import { Game } from '../../src/core/Game';
import { discoverPlugins } from '../../src/core/registries';
import type { GamePlugin } from '../../src/core/Systems';
import { FOUNDATION_PLUGINS, pinFoundationContent } from './_foundation';

/**
 * The whole game as it ships - every auto-discovered plugin and every registered piece of content -
 * must start without a browser. Unit tests of other modules run in Node, so a plugin that touches
 * `window`, `document` or an AudioContext at install time (instead of checking `ctx.render` /
 * `ctx.ui` first) would break all of them. This file names no plugin and no content id: it holds
 * for whatever is in the source tree.
 */
describe('the shipped game boots headless with everything that is discovered', () => {
  it('every plugin installs, prepares and boots without an error; a run starts, steps and returns to the menu', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const game = new Game({ storage: null, seed: 3 });
    await game.prepare({ timeoutMs: 50 });
    game.boot();
    const ctx = game.ctx;
    expect(ctx.state.current).toBe('MainMenu');
    expect(ctx.level).not.toBeNull();

    ctx.services.flow.startShift();
    expect(ctx.state.isSimulating).toBe(true);
    game.simulate(2);
    game.frame(1 / 60);
    ctx.services.flow.returnToMenu();
    expect(ctx.state.current).toBe('MainMenu');
    game.dispose();
    expect(errors.mock.calls.map((c) => c.map(String).join(' '))).toEqual([]);
  });

  it('plugin ids are unique after priorities are resolved and every plugin has an install()', () => {
    const plugins = discoverPlugins();
    expect(plugins.length).toBeGreaterThan(0);
    expect(new Set(plugins.map((p) => p.id)).size).toBe(plugins.length);
    for (const p of plugins) expect(typeof p.install, `plugin "${p.id}"`).toBe('function');
  });
});

/**
 * The shared combat scripts (tests/e2e/smoke.cjs, combat.cjs) run against the full build. Modules
 * that put things on a floor at run time - colleagues, loot, routine props - must stay out of the
 * hall while those scripts run: `__FT__.useArcadeFlow()` raises `ctx.debug.bareFloors` and has the
 * floor built anew, and such a module checks the flag in its onFloorLoaded.
 */
describe('bare floors for the shared combat tests', () => {
  it('useArcadeFlow() raises ctx.debug.bareFloors and rebuilds the floor; { bare: false } lowers it again', () => {
    const dressed: Array<{ floorId: string; bare: boolean }> = [];
    const dresser: GamePlugin = {
      id: 'test-dresser',
      install(ctx) {
        ctx.systems.add({
          id: 'test-dresser',
          onFloorLoaded(level) {
            // What a loot spawner or a colleague spawner does: nothing while a test asked for bare floors.
            dressed.push({ floorId: level.id, bare: ctx.debug.bareFloors });
          },
        });
      },
    };
    const game = new Game({ storage: null, seed: 5, noAutoPlugins: true, plugins: [...FOUNDATION_PLUGINS, dresser] });
    pinFoundationContent(game.ctx);
    game.boot();
    const holder = {};
    const debug = installDebugApi(holder);
    debug.attach(game);
    const ctx = game.ctx;

    expect(ctx.debug.bareFloors).toBe(false);
    expect(dressed).toEqual([{ floorId: 'lobby', bare: false }]);
    const backdrop = ctx.level;

    debug.api.useArcadeFlow({ autoStartWaves: false });
    expect(ctx.debug.bareFloors).toBe(true);
    // The menu backdrop was built without the flag: it is rebuilt at once.
    expect(ctx.level).not.toBe(backdrop);
    expect(dressed).toEqual([
      { floorId: 'lobby', bare: false },
      { floorId: 'lobby', bare: true },
    ]);

    // The run starts on the bare floor that is already there: no third build.
    ctx.services.flow.startShift();
    expect(ctx.state.current).toBe('ActionMode');
    expect(dressed.length).toBe(2);

    // Calling it again with the same wish changes nothing in the middle of a run.
    const inRun = ctx.level;
    debug.api.useArcadeFlow({ autoStartWaves: false });
    expect(ctx.level).toBe(inRun);

    // Asking for the dressing back during a run leaves the floor alone; the next run builds it anew.
    debug.api.useArcadeFlow({ autoStartWaves: false, bare: false });
    expect(ctx.debug.bareFloors).toBe(false);
    expect(ctx.level).toBe(inRun);
    ctx.services.flow.returnToMenu();
    expect(dressed[dressed.length - 1]).toEqual({ floorId: 'lobby', bare: false });
    expect(dressed.length).toBe(3);
    game.dispose();
  });
});
