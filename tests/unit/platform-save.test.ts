import { describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../src/core/EventBus';
import { Game } from '../../src/core/Game';
import type { GameContext } from '../../src/core/GameContext';
import { SAVE_MODULE_IDS } from '../../src/core/ids';
import { SaveLeaderboard } from '../../src/core/Leaderboard';
import { HAPTIC_KINDS, WebPlatform, type HapticKind, type IPlatform, type SafeAreaInsets } from '../../src/core/platform';
import { LocalStorageSaveSystem, type SaveMirror } from '../../src/core/SaveSystem';
import type { GamePlugin } from '../../src/core/Systems';
import { createFight, enemyType, memoryStorage, yawTo } from './_fight';
import { FOUNDATION_PLUGINS, pinFoundationContent } from './_foundation';

/**
 * The hooks a platform module (an embedded web view of a messenger, a store wrapper) builds on:
 * the `platform` service, the save mirror, and the plugin step that runs before the first screen.
 */

/** A platform that records what the game asks of it. */
class FakePlatform implements IPlatform {
  readonly id = 'fake';
  displayName: string | null = 'Alex T.';
  isTouchPrimary = true;
  safeArea: SafeAreaInsets = { top: 48, right: 0, bottom: 20, left: 0 };
  readyCalls = 0;
  enabled: boolean | null = null;
  readonly pulses: HapticKind[] = [];
  disposed = false;
  ready(): void {
    this.readyCalls++;
  }
  haptic(kind: HapticKind): void {
    if (this.enabled !== false) this.pulses.push(kind);
  }
  setHapticsEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }
  dispose(): void {
    this.disposed = true;
  }
}

function headless(plugins: GamePlugin[] = [], storage = memoryStorage()): { game: Game; ctx: GameContext } {
  const game = new Game({ storage, seed: 1, noAutoPlugins: true, plugins: [...FOUNDATION_PLUGINS, ...plugins] });
  pinFoundationContent(game.ctx);
  return { game, ctx: game.ctx };
}

describe('platform service', () => {
  it('the default is a plain web platform that is harmless without a window', () => {
    const { game, ctx } = headless();
    game.boot();
    const p = ctx.services.platform;
    expect(p.id).toBe('web');
    expect(p.displayName).toBeNull();
    expect(p.isTouchPrimary).toBe(false);
    expect(p.safeArea).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    for (const kind of HAPTIC_KINDS) expect(() => p.haptic(kind)).not.toThrow();
    expect(() => p.ready()).not.toThrow();
    game.dispose();
  });

  it('the web platform vibrates only on a touch device, after a touch, and while haptics are on', () => {
    const vibrate = vi.fn(() => true);
    const activation = { hasBeenActive: false };
    const win = {
      navigator: { maxTouchPoints: 5, vibrate, userActivation: activation },
      matchMedia: (query: string) => ({ matches: query === '(pointer: coarse)' }),
    } as unknown as Window & typeof globalThis;
    const p = new WebPlatform(win);
    expect(p.isTouchPrimary).toBe(true);
    p.haptic('medium');
    expect(vibrate).not.toHaveBeenCalled(); // no touch yet: a browser would refuse and report it
    activation.hasBeenActive = true;
    p.haptic('medium');
    expect(vibrate).toHaveBeenCalledTimes(1);
    p.setHapticsEnabled(false);
    p.haptic('heavy');
    expect(vibrate).toHaveBeenCalledTimes(1);

    const desktop = new WebPlatform({ navigator: { maxTouchPoints: 0, vibrate }, matchMedia: () => ({ matches: false }) } as unknown as Window & typeof globalThis);
    desktop.haptic('heavy');
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it('a plugin replaces it: ready() once after the first screen, touch as the device, the haptics setting applied', () => {
    const fake = new FakePlatform();
    const order: string[] = [];
    const plugin: GamePlugin = {
      id: 'fake-platform',
      order: -100,
      install(ctx) {
        ctx.services.provide('platform', fake);
        ctx.events.on('gameStateChanged', ({ to }) => order.push(`state:${to}`));
      },
    };
    const { game, ctx } = headless([plugin]);
    expect(fake.readyCalls).toBe(0);
    game.boot();
    expect(ctx.services.platform).toBe(fake);
    expect(fake.readyCalls).toBe(1);
    expect(order).toEqual(['state:MainMenu']);
    expect(ctx.input.lastDevice).toBe('touch');
    expect(fake.enabled).toBe(true);
    ctx.settings.set('haptics', false);
    expect(fake.enabled).toBe(false);
    expect(ctx.debug.snapshotProviders.get('platform')?.()).toMatchObject({ id: 'fake', touchPrimary: true, displayName: 'Alex T.', safeArea: { top: 48, bottom: 20 } });
    game.dispose();
  });

  it('hits landed and taken and a knock-out reach platform.haptic()', () => {
    const fake = new FakePlatform();
    const f = createFight({
      plugins: [...FOUNDATION_PLUGINS, { id: 'fake-platform', order: -100, install: (ctx) => ctx.services.provide('platform', fake) }],
      types: [enemyType('bag')],
    });
    f.place(0, 0, 0);
    f.spawn('bag', 0, 1.4, { facing: Math.PI });
    f.game.scripted.press('attackLight');
    expect(f.until(() => f.events('attackHit').length > 0, 120)).toBeGreaterThan(0);
    expect(fake.pulses).toContain('light');
    f.game.scripted.press('attackHeavy');
    expect(f.until(() => f.events('attackHit').length > 1, 240)).toBeGreaterThan(0);
    expect(fake.pulses).toContain('medium');

    fake.pulses.length = 0;
    f.ctx.damage.deal({ target: f.ctx.player, amount: 5, kind: 'melee' });
    expect(fake.pulses).toEqual(['heavy']);
    f.ticks(90); // past the mercy window after a hit
    f.ctx.damage.deal({ target: f.ctx.player, amount: 100000, kind: 'melee' });
    expect(fake.pulses).toContain('error');
    f.dispose();
  });

  it('the host can deactivate the app: a running game pauses and stays paused when it is back', () => {
    const f = createFight();
    const seen: boolean[] = [];
    f.ctx.events.on('appActiveChanged', ({ active }) => seen.push(active));
    expect(f.game.appActive).toBe(true);
    expect(f.ctx.state.current).toBe('ActionMode');
    f.game.setAppActive(false);
    expect(f.game.appActive).toBe(false);
    expect(f.ctx.state.isPaused).toBe(true);
    f.game.setAppActive(false);
    f.game.setAppActive(true);
    expect(f.ctx.state.isPaused).toBe(true); // the player resumes, not the host
    expect(seen).toEqual([false, true]);
    f.dispose();
  });

  it('back() is the Esc key: pause in play, resume from the pause screen', () => {
    const f = createFight();
    f.game.back();
    f.ticks(1);
    expect(f.ctx.state.isPaused).toBe(true);
    f.game.back();
    f.game.frame(1 / 60);
    expect(f.ctx.state.current).toBe('ActionMode');
    // The press that resumed the game does not pause it again.
    f.ticks(3);
    expect(f.ctx.state.current).toBe('ActionMode');
    f.dispose();
  });

  it('the leaderboard suggests the platform name until the player has typed one', () => {
    const save = new LocalStorageSaveSystem(memoryStorage());
    save.load();
    let platformName: string | null = '  Alex\u0007   the   Teller with a very long name ';
    const board = new SaveLeaderboard(save, new EventBus(), () => platformName);
    expect(board.suggestedName).toBe('Alex the Teller ');
    platformName = null;
    expect(board.suggestedName).toBe('');
    platformName = 'Alex';
    expect(board.submit({ name: 'Dana', score: 500, level: 2, day: 1 })).toBe(1);
    expect(board.suggestedName).toBe('Dana');
    expect(SAVE_MODULE_IDS).toContain('leaderboard');
    expect(SAVE_MODULE_IDS).toContain('platform');
  });
});

describe('plugins prepare before the first screen', () => {
  it('prepare() installs the plugins, waits for their promises, and boot() then shows the menu', async () => {
    const order: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const plugin: GamePlugin = {
      id: 'slow-host',
      install(ctx) {
        order.push('install');
        ctx.events.on('gameStateChanged', ({ to }) => order.push(`state:${to}`));
      },
      async prepare() {
        order.push('prepare:start');
        await gate;
        order.push('prepare:end');
      },
    };
    const { game, ctx } = headless([plugin]);
    let prepared = false;
    const waiting = game.prepare().then(() => {
      prepared = true;
    });
    await Promise.resolve();
    expect(order).toEqual(['install', 'prepare:start']);
    expect(prepared).toBe(false);
    expect(ctx.state.started).toBe(false);
    release();
    await waiting;
    game.boot();
    expect(order).toEqual(['install', 'prepare:start', 'prepare:end', 'state:MainMenu']);
    // Once is once: neither a second prepare() nor boot() runs the hook again.
    await game.prepare();
    expect(order.filter((o) => o === 'prepare:start')).toHaveLength(1);
    game.dispose();
  });

  it('a plugin that fails or never finishes does not stop the game', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const plugins: GamePlugin[] = [
      { id: 'throws', install: () => {}, prepare: () => { throw new Error('no bridge'); } },
      { id: 'rejects', install: () => {}, prepare: () => Promise.reject(new Error('offline')) },
      { id: 'hangs', install: () => {}, prepare: () => new Promise<void>(() => {}) },
    ];
    const { game, ctx } = headless(plugins);
    await game.prepare({ timeoutMs: 20 });
    game.boot();
    expect(ctx.state.current).toBe('MainMenu');
    const text = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(text).toContain('"throws" failed to prepare');
    expect(text).toContain('"rejects" failed to prepare');
    expect(text).toContain('still preparing after 20 ms');
    game.dispose();
  });

  it('boot() without prepare() still runs the hook before the first screen', () => {
    const order: string[] = [];
    const plugin: GamePlugin = {
      id: 'sync-host',
      install: (ctx) => void ctx.events.on('gameStateChanged', ({ to }) => order.push(`state:${to}`)),
      prepare: () => void order.push('prepare'),
    };
    const { game } = headless([plugin]);
    game.boot();
    expect(order).toEqual(['prepare', 'state:MainMenu']);
    game.dispose();
  });
});

describe('save: local copy first, a mirror second', () => {
  it('every commit reaches the mirror with a growing revision, also when local storage refuses', () => {
    const storage = memoryStorage();
    const save = new LocalStorageSaveSystem(storage);
    save.load();
    const pushed: Array<{ text: string; revision: number }> = [];
    const remove = save.addMirror({ id: 'cloud', push: (text, revision) => void pushed.push({ text, revision }) });
    save.data.profile.totalXp = 10;
    save.commit();
    save.data.profile.totalXp = 20;
    save.commit();
    expect(pushed.map((p) => p.revision)).toEqual([1, 2]);
    expect(pushed[1]?.text).toBe(storage.map.values().next().value);
    expect(pushed[1]?.text).toBe(save.serialize());

    storage.setItem = () => {
      throw new Error('quota');
    };
    save.data.profile.totalXp = 30;
    expect(save.commit()).toBe(false);
    expect(pushed).toHaveLength(3);

    remove();
    save.commit();
    expect(pushed).toHaveLength(3);
  });

  it('a mirror that throws or rejects is reported once and never breaks a commit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const save = new LocalStorageSaveSystem(memoryStorage());
    save.load();
    const bad: SaveMirror = { id: 'bad', push: () => Promise.reject(new Error('offline')) };
    const worse: SaveMirror = { id: 'worse', push: () => { throw new Error('boom'); } };
    save.addMirror(bad);
    save.addMirror(worse);
    expect(save.commit()).toBe(true);
    expect(save.commit()).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('mirror "bad"'))).toHaveLength(1);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('mirror "worse"'))).toHaveLength(1);
  });

  it('adopt() takes a newer copy, refuses an older or damaged one, and does not echo to mirrors', () => {
    const other = new LocalStorageSaveSystem(memoryStorage());
    other.load();
    other.data.profile.totalXp = 900;
    other.data.settings.lang = 'en';
    for (let i = 0; i < 5; i++) other.commit();
    const cloud = other.serialize();

    const storage = memoryStorage();
    const local = new LocalStorageSaveSystem(storage);
    local.load();
    local.commit();
    const pushed: number[] = [];
    local.addMirror({ id: 'cloud', push: (_text, revision) => void pushed.push(revision) });

    expect(local.adopt('{"not":"a save"}')).toBe('invalid');
    expect(local.adopt(cloud.replace('900', '901'))).toBe('invalid'); // checksum
    expect(local.adopt(cloud)).toBe('adopted');
    expect(local.data.profile.totalXp).toBe(900);
    expect(local.data.revision).toBe(5);
    expect(pushed).toEqual([]);
    // The adopted copy is the local one now: a fresh game reads it from storage.
    const again = new LocalStorageSaveSystem(storage);
    again.load();
    expect(again.data.profile.totalXp).toBe(900);
    expect(again.data.revision).toBe(5);

    // Playing on makes the local copy newer; the old cloud text is refused, unless forced.
    local.data.profile.totalXp = 950;
    local.commit();
    expect(pushed).toEqual([6]);
    expect(local.adopt(cloud)).toBe('older');
    expect(local.data.profile.totalXp).toBe(950);
    expect(local.adopt(cloud, { force: true })).toBe('adopted');
    expect(local.data.profile.totalXp).toBe(900);
  });

  it('game.adoptSave() in prepare(): the first screen already shows the cloud career', async () => {
    const elsewhere = createFight({ storage: memoryStorage() });
    elsewhere.ctx.player.stats.addXp(5000, 'test', true);
    elsewhere.ctx.settings.set('lang', 'uz');
    elsewhere.game.persistProfile();
    const cloud = elsewhere.ctx.save.serialize();
    const level = elsewhere.ctx.player.stats.level;
    expect(level).toBeGreaterThan(1);
    elsewhere.dispose();

    const seen: string[] = [];
    const plugin: GamePlugin = {
      id: 'cloud-save',
      install: (ctx) => {
        ctx.events.on('saveAdopted', ({ revision }) => seen.push(`adopted:${revision}`));
        ctx.events.on('languageChanged', ({ lang }) => seen.push(`lang:${lang}`));
      },
      async prepare(ctx) {
        await Promise.resolve();
        seen.push(ctx.game.adoptSave(cloud));
      },
    };
    const { game, ctx } = headless([plugin]);
    expect(ctx.loc.lang).toBe('ru');
    await game.prepare();
    game.boot();
    expect(seen[0]).toBe('lang:uz');
    expect(seen).toContain('adopted');
    expect(ctx.loc.lang).toBe('uz');
    expect(ctx.player.stats.level).toBe(level);
    game.dispose();
  });

  it('adoptSave() is applied in the main menu and refused while a run is on', () => {
    const donor = new LocalStorageSaveSystem(memoryStorage());
    donor.load();
    donor.data.profile.totalXp = 7777;
    donor.data.hasProgress = true;
    for (let i = 0; i < 50; i++) donor.commit();
    const cloud = donor.serialize();

    const f = createFight({ start: false });
    expect(f.ctx.state.current).toBe('MainMenu');
    expect(f.ctx.services.flow.canContinue).toBe(false);
    f.ctx.services.flow.startShift();
    expect(f.game.adoptSave(cloud)).toBe('busy');
    expect(f.ctx.save.data.profile.totalXp).not.toBe(7777);
    f.ctx.services.flow.returnToMenu();
    expect(f.game.adoptSave(cloud)).toBe('adopted');
    expect(f.ctx.player.stats.totalXp).toBe(7777);
    expect(f.ctx.services.flow.canContinue).toBe(true);
    expect(f.last('saveAdopted')?.payload.revision).toBe(f.ctx.save.data.revision);
    f.dispose();
  });
});

describe('karma gains follow the hero\'s stat', () => {
  it('karmaGainMultiplier scales a good deed and nothing else', () => {
    const f = createFight();
    const score = f.ctx.services.score;
    const step = f.ctx.config.balance.karmaGoodDeed;
    const before = f.ctx.run.karmaMultiplier;
    score.goodDeed('plain');
    expect(f.ctx.run.karmaMultiplier).toBeCloseTo(before + step, 6);
    f.ctx.player.stats.addModifier({ id: 'test-karma', stat: 'karmaGainMultiplier', op: 'mul', value: 2, source: 'upgrade:test-karma' });
    score.goodDeed('doubled');
    expect(f.ctx.run.karmaMultiplier).toBeCloseTo(before + step * 3, 6);
    const mid = f.ctx.run.karmaMultiplier;
    score.badDeed('unscaled');
    expect(f.ctx.run.karmaMultiplier).toBeCloseTo(mid - f.ctx.config.balance.karmaBadDeed, 6);
    f.dispose();
  });
});

// yawTo is part of the shared helpers; keep the import honest for editors that prune unused ones.
void yawTo;
