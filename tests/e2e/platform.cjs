/*
 * End-to-end check of the platform hooks on a phone-sized touch screen: `npm run e2e -- platform`.
 *
 * What a platform module (an embedded web view of a messenger, a store wrapper) relies on:
 *   - the default `platform` service of a plain browser, touch recognised before any touch;
 *   - safe-area insets published with `safeAreaChanged` move the HUD and the touch controls;
 *   - `game.setAppActive(false)` pauses, `game.back()` acts like Esc;
 *   - the save reaches a mirror on every commit and a newer copy can be adopted in the menu;
 *   - a plain browser start makes no network request and logs no error (also none from vibration).
 */
const { openGame, PLAY } = require('./_harness.cjs');

(async () => {
  const t = await openGame({
    viewport: { width: 390, height: 844 },
    context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  });
  const { page, check } = t;
  const platform = async () => (await t.snap()).extra.platform;
  const padding = () =>
    page.evaluate(() => {
      const px = (el, prop) => (el ? parseFloat(getComputedStyle(el)[prop]) : NaN);
      const hud = document.querySelector('.ft-hud');
      const screen = document.querySelector('[data-screen="main-menu"]');
      const pause = document.querySelector('.ft-touch-pause');
      const buttons = document.querySelector('.ft-touch-buttons');
      return {
        hudTop: px(hud, 'paddingTop'),
        hudBottom: px(hud, 'paddingBottom'),
        screenTop: px(screen, 'paddingTop'),
        pauseTop: pause ? pause.getBoundingClientRect().top : NaN,
        buttonsBottom: buttons ? window.innerHeight - buttons.getBoundingClientRect().bottom : NaN,
      };
    });

  try {
    // ---- the default platform --------------------------------------------------------------------
    let p = await platform();
    check('the default platform is the plain web one', p.id === 'web' && p.displayName === null, JSON.stringify(p));
    check('a phone is a touch-primary device before any touch', p.touchPrimary === true && (await t.snap()).input.device === 'touch', JSON.stringify(p));
    check('no insets are reported by a browser tab', p.safeArea.top === 0 && p.safeArea.bottom === 0, JSON.stringify(p.safeArea));
    check('the haptics setting is listed for the settings screen', await t.ft(() => window.__FT__.ctx.settings.descriptors('controls').some((d) => d.key === 'haptics')));

    // ---- save mirror: local first, the mirror second ------------------------------------------------
    const mirrored = await t.ft(() => {
      const ctx = window.__FT__.ctx;
      window.__mirror = [];
      ctx.save.addMirror({ id: 'e2e', push: (text, revision) => void window.__mirror.push({ text, revision }) });
      const before = ctx.save.data.revision;
      ctx.settings.set('showFps', true);
      ctx.settings.set('showFps', false);
      return { before, pushes: window.__mirror.map((m) => m.revision), same: window.__mirror[1].text === ctx.save.serialize() };
    });
    check('every commit reaches the mirror with the next revision', mirrored.pushes.length === 2 && mirrored.pushes[0] === mirrored.before + 1 && mirrored.pushes[1] === mirrored.before + 2 && mirrored.same, JSON.stringify(mirrored));

    const adopted = await t.ft(() => {
      const f = window.__FT__;
      const ctx = f.ctx;
      // A "cloud" copy that is further along: more commits, another language, a run to continue.
      const mine = ctx.save.serialize();
      ctx.save.data.profile.totalXp = 4000;
      ctx.save.data.hasProgress = true;
      ctx.save.data.settings.lang = 'en';
      for (let i = 0; i < 3; i++) ctx.save.commit();
      const cloud = ctx.save.serialize();
      const back = ctx.save.adopt(mine, { force: true }); // the device is behind again
      ctx.settings.useDescriptors(ctx.registries.settings);
      const older = ctx.game.adoptSave(mine);
      const result = ctx.game.adoptSave(cloud);
      return { back, older, result, xp: ctx.player.stats.totalXp, lang: ctx.loc.lang, revision: ctx.save.data.revision };
    });
    await t.frames(2);
    const resume = await page.evaluate(() => {
      const b = document.querySelector('[data-screen="main-menu"] [data-action="continue"]');
      return b ? { hidden: b.hidden, text: b.textContent } : null;
    });
    check('a copy that is not newer is refused', adopted.back === 'adopted' && adopted.older === 'older', JSON.stringify(adopted));
    check('a newer copy is adopted in the menu: profile and language follow', adopted.result === 'adopted' && adopted.xp === 4000 && adopted.lang === 'en', JSON.stringify(adopted));
    check('the menu offers "Continue" right after the adoption', resume !== null && resume.hidden === false, JSON.stringify(resume));
    await t.ft(() => {
      const ctx = window.__FT__.ctx;
      ctx.save.reset('all');
      ctx.game.applyProfile();
      ctx.settings.set('lang', 'ru');
    });

    // ---- safe area -----------------------------------------------------------------------------------
    const before = await padding();
    await t.ft(() => window.__FT__.ctx.events.emit('safeAreaChanged', { top: 56, right: 0, bottom: 34, left: 0 }));
    await t.frames(2);
    let after = await padding();
    check('the menu keeps clear of the reported top inset', Math.abs(after.screenTop - before.screenTop - 56) < 0.6, `${before.screenTop} -> ${after.screenTop}`);

    await t.play();
    await t.frames(3);
    await t.ft(() => window.__FT__.stepTicks(2));
    await t.frames(3);
    after = await padding();
    const safe = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:absolute;width:var(--ft-safe);height:0';
      document.querySelector('.ft-ui').append(probe);
      const w = probe.getBoundingClientRect().width;
      probe.remove();
      return w;
    });
    check('touch controls are on screen from the first frame of play', Number.isFinite(after.pauseTop) && Number.isFinite(after.buttonsBottom), JSON.stringify(after));
    check('the HUD is padded by the design margin plus the insets', Math.abs(after.hudTop - (safe + 56)) < 0.6 && Math.abs(after.hudBottom - (safe + 34)) < 0.6, `safe=${safe} ${JSON.stringify(after)}`);
    check('the pause button sits below the top inset, the buttons above the bottom one', Math.abs(after.pauseTop - (safe + 56)) < 1 && Math.abs(after.buttonsBottom - (safe + 34)) < 1, JSON.stringify(after));
    await t.shot('platform_phone_insets');
    await t.ft(() => window.__FT__.ctx.events.emit('safeAreaChanged', { top: 0, right: 0, bottom: 0, left: 0 }));
    await t.frames(2);
    after = await padding();
    check('insets going back to zero restore the design margin', Math.abs(after.hudTop - safe) < 0.6, `${after.hudTop} vs ${safe}`);

    // ---- lifecycle and the back button ------------------------------------------------------------------
    let s = await t.snap();
    check('the run is on', s.state === 'ActionMode', s.state);
    const rootData = () => page.evaluate(() => ({ ...document.querySelector('.ft-ui').dataset }));
    let attrs = await rootData();
    check('the UI root tells stylesheets the device, the state, the visor and the platform', attrs.device === 'touch' && attrs.state === 'ActionMode' && attrs.platform === 'web' && (attrs.visor === 'on' || attrs.visor === 'off'), JSON.stringify(attrs));
    const visorBefore = attrs.visor;
    const visorNow = await t.ft(() => {
      const f = window.__FT__;
      f.press('visor');
      f.stepTicks(2);
      return f.ctx.player.stats.isVisorActive;
    });
    attrs = await rootData();
    check('the visor attribute follows the visor', attrs.visor !== visorBefore && attrs.visor === (visorNow ? 'on' : 'off'), `${visorBefore} -> ${attrs.visor}, active ${visorNow}`);
    const life = await t.ft(() => {
      const f = window.__FT__;
      const seen = [];
      const off = f.ctx.events.on('appActiveChanged', ({ active }) => seen.push(active));
      f.ctx.game.setAppActive(false);
      const paused = f.snapshot().state;
      f.ctx.game.setAppActive(true);
      const still = f.snapshot().state;
      off();
      return { paused, still, seen, extra: f.snapshot().extra.platform.appActive };
    });
    check('the host deactivating the app pauses the game; coming back does not resume it', life.paused === 'Paused' && life.still === 'Paused' && life.seen.join() === 'false,true' && life.extra === true, JSON.stringify(life));
    check('the state attribute follows the pause', (await rootData()).state === 'Paused');
    await page.waitForSelector('[data-screen="pause"] [data-action="resume"]', { state: 'visible', timeout: 5000 });
    await t.ft(() => window.__FT__.ctx.game.back());
    await page.waitForFunction(() => window.__FT__.snapshot().state === 'ActionMode', null, { timeout: 5000 });
    check('back() on the pause screen resumes', true);
    await t.ft(() => {
      const f = window.__FT__;
      f.ctx.game.back();
      f.stepTicks(1);
    });
    s = await t.snap();
    check('back() in play pauses', s.state === 'Paused', s.state);
    await t.ft(() => window.__FT__.ctx.game.back());
    await page.waitForFunction(() => window.__FT__.snapshot().state === 'ActionMode', null, { timeout: 5000 });

    // ---- haptics: nothing is logged, whatever the device answers --------------------------------------
    const pulses = await t.ft(() => {
      const f = window.__FT__;
      const calls = [];
      const original = navigator.vibrate ? navigator.vibrate.bind(navigator) : null;
      try {
        Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (pattern) => (calls.push(pattern), true) });
      } catch {
        return { skipped: true };
      }
      f.setVitals({ health: 100 });
      f.ctx.damage.deal({ target: f.ctx.player, amount: 5, kind: 'melee' });
      const on = calls.length;
      f.ctx.settings.set('haptics', false);
      f.stepTicks(90);
      f.ctx.damage.deal({ target: f.ctx.player, amount: 5, kind: 'melee' });
      const off = calls.length - on;
      f.ctx.settings.set('haptics', true);
      if (original) Object.defineProperty(navigator, 'vibrate', { configurable: true, value: original });
      return { skipped: false, on, off, active: navigator.userActivation ? navigator.userActivation.hasBeenActive : null };
    });
    check('a hit vibrates once the player has touched the page, and not with haptics off', pulses.skipped || (pulses.on >= 1 && pulses.off === 0), JSON.stringify(pulses));

    p = await platform();
    check('the platform section of the snapshot follows the save', typeof p.saveRevision === 'number' && p.saveRevision > 0, JSON.stringify(p));
    check('PLAY selector is still the menu contract', typeof PLAY === 'string');
  } catch (error) {
    t.fail(error);
  }
  await t.finish();
})();
