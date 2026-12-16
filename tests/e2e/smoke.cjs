/*
 * End-to-end smoke test of the BUILT game (dist/index.html) in headless Chromium with software
 * WebGL. Run `npm run build` first, then `npm run e2e`.
 *
 * It fails on any console error, page error or network request, clicks through the menu like a
 * player and then drives the simulation only through window.__FT__ (never through wall-clock time).
 *
 * Playwright is taken from the machine's global installation; it is deliberately not a dependency
 * of this project.
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

function loadPlaywright() {
  const candidates = ['playwright', '/opt/node-tools/node_modules/playwright'];
  try {
    const globalRoot = require('child_process').execSync('npm root -g', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (globalRoot) candidates.push(path.join(globalRoot, 'playwright'));
  } catch {
    /* no npm on the path: the fixed candidates still apply */
  }
  for (const id of candidates) {
    try {
      return require(id);
    } catch {
      /* try the next location */
    }
  }
  throw new Error('Playwright was not found. It must be installed globally (it is not a project dependency).');
}

const DIST = path.resolve(__dirname, '../../dist/index.html');
// Every screen root carries data-screen="<id>"; scope the selectors so hidden screens never match.
const PLAY = '[data-screen="main-menu"] [data-action="play"]';
const LANG = (lang) => `[data-screen="main-menu"] [data-lang="${lang}"]`;
const SHOT_DIR = process.env.FT_E2E_SHOTS || '';
const results = [];
let failed = 0;

function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  [${detail}]` : ''}`);
}
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const fmt = (n) => (typeof n === 'number' ? Number(n.toFixed(4)) : n);

(async () => {
  if (!fs.existsSync(DIST)) {
    console.error(`dist/index.html is missing (${DIST}). Run "npm run build" first.`);
    process.exit(2);
  }
  const distFiles = fs.readdirSync(path.dirname(DIST));
  check('build is a single file', distFiles.length === 1 && distFiles[0] === 'index.html', distFiles.join(', '));
  const html = fs.readFileSync(DIST, 'utf8');
  check('title is "Free Teller"', /<title>Free Teller<\/title>/.test(html));
  check('responsive viewport meta without viewport-fit=cover', /<meta name="viewport" content="[^"]*width=device-width[^"]*"/.test(html) && !/viewport-fit=cover/.test(html));
  check('no external script, style or font references', !/(src|href)="https?:/.test(html) && !/url\(\s*["']?https?:/.test(html) && !/@import\s+url/.test(html));

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

  const consoleErrors = [];
  const pageErrors = [];
  const requests = [];
  const dialogs = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e && e.stack ? e.stack : e)));
  page.on('request', (r) => {
    const url = r.url();
    if (!url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:')) requests.push(url);
  });
  page.on('dialog', (d) => {
    dialogs.push(d.type());
    d.dismiss().catch(() => {});
  });

  const ft = (fn, arg) => page.evaluate(fn, arg);
  const snap = () => page.evaluate(() => window.__FT__.snapshot());
  const shot = async (name) => {
    if (!SHOT_DIR) return;
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.evaluate(() => window.__FT__.render());
    await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`) });
  };

  try {
    await page.goto(pathToFileURL(DIST).href);
    check('window.__FT__ exists as soon as the page has loaded', await ft(() => typeof window.__FT__ === 'object' && window.__FT__ !== null));
    await page.waitForFunction(() => window.__FT__ && (window.__FT__.ready || window.__FT__.error), null, { timeout: 90000 });
    const bootError = await ft(() => window.__FT__.error);
    check('game booted', bootError === null, bootError);
    if (bootError) throw new Error(`boot failed: ${bootError}`);

    // ---- main menu ----------------------------------------------------------------------------
    let s = await snap();
    check('starts in MainMenu', s.state === 'MainMenu', s.state);
    check('main menu screen is open', s.ui && s.ui.screens.includes('main-menu'), s.ui && s.ui.screens.join(','));
    check('default language is Russian', s.lang === 'ru', s.lang);
    check('snapshot is plain JSON', await ft(() => JSON.stringify(window.__FT__.snapshot()).length > 200));
    const playText = () => page.textContent(PLAY);
    check('Play button reads "Играть"', (await playText()).trim() === 'Играть', await playText());
    await page.click(LANG('en'));
    check('language switch to English', (await playText()).trim() === 'Play', await playText());
    await page.click(LANG('uz'));
    const uz = (await playText()).trim();
    check('language switch to Uzbek', uz.length > 0 && uz !== 'Play' && uz !== 'Играть', uz);
    check('Uzbek label uses the letter oʻ (U+02BB)', (await page.textContent(LANG('uz'))).includes('ʻ'), await page.textContent(LANG('uz')));
    const glyphs = await ft(async (playSelector) => {
      const family = getComputedStyle(document.querySelector(playSelector)).fontFamily.split(',')[0].trim();
      await Promise.all([document.fonts.load(`16px ${family}`, 'Oʻzbekcha gʻ'), document.fonts.load(`16px ${family}`, 'Играть')]);
      await document.fonts.ready;
      const g = document.createElement('canvas').getContext('2d');
      const width = (font, text) => {
        g.font = font;
        return g.measureText(text.repeat(12)).width;
      };
      // A glyph that comes from the bundled font measures the same whatever fallback follows it.
      const fromBundled = (text) => {
        const a = width(`32px ${family}, monospace`, text);
        const b = width(`32px ${family}, serif`, text);
        const mono = width('32px monospace', text);
        const serif = width('32px serif', text);
        return { same: a === b, distinguishable: mono !== serif, a, mono, serif };
      };
      return {
        family,
        loaded: [...document.fonts].filter((f) => f.status === 'loaded').length,
        checkLatin: document.fonts.check(`16px ${family}`, 'Oʻzbekcha gʻ'),
        checkCyrillic: document.fonts.check(`16px ${family}`, 'Играть'),
        okina: fromBundled('ʻ'),
        cyrillic: fromBundled('Ж'),
        latin: fromBundled('g'),
      };
    }, PLAY);
    check('bundled font faces are loaded (Latin and Cyrillic)', glyphs.loaded >= 2 && glyphs.checkLatin && glyphs.checkCyrillic, `${glyphs.family}, ${glyphs.loaded} faces loaded`);
    check('the bundled font draws the Uzbek letter mark U+02BB itself', glyphs.okina.same && glyphs.okina.distinguishable, JSON.stringify(glyphs.okina));
    check('the bundled font draws Cyrillic itself', glyphs.cyrillic.same && glyphs.cyrillic.distinguishable, JSON.stringify(glyphs.cyrillic));
    await page.click(LANG('ru'));
    check('language switch back to Russian', (await playText()).trim() === 'Играть');
    check('menu simulation is frozen (tick 0)', (await snap()).tick === 0);
    await shot('e2e-menu');

    // ---- Play ---------------------------------------------------------------------------------
    // This script is about the hero and the floor; the waves have their own script (combat.cjs).
    // The foundation's arcade flow is pinned, so the script does not depend on the game's real director.
    await ft(() => window.__FT__.useArcadeFlow({ autoStartWaves: false }));
    await page.click(PLAY);
    await ft(() => window.__FT__.pause());
    s = await snap();
    check('Play enters ActionMode', s.state === 'ActionMode', s.state);
    check('the flow director is in its fighting phase with the waves held back', s.flow.phase === 'fighting' && s.waves.active === false && s.enemies.length === 0, JSON.stringify({ flow: s.flow, waves: s.waves }));
    check('the lobby is loaded', s.floor && s.floor.id === 'lobby', s.floor && s.floor.id);
    check('HUD is shown in action mode', s.ui && s.ui.hud === 'action' && !s.ui.screens.includes('main-menu'), JSON.stringify(s.ui));
    check('realtime loop is paused for scripted stepping', s.realtimePaused === true);
    check('hero starts with full bars', s.player.health === 100 && s.player.stamina === 100 && s.player.visorEnergy === 100);
    check('the scene is rendered', s.render && s.render.calls > 0 && s.render.triangles > 1000, JSON.stringify(s.render));
    check('floor build is under 3 s', s.floor.stats.buildMs < 3000, `${fmt(s.floor.stats.buildMs)} ms`);

    // ---- move forward: 6.5 m/s ------------------------------------------------------------------
    const start = s.player;
    const tick0 = s.tick;
    const steps = await ft(() => {
      window.__FT__.hold('moveForward');
      return window.__FT__.step(1);
    });
    s = await snap();
    check('step(1) runs exactly 60 fixed steps', steps === 60 && s.tick - tick0 === 60, `${steps} / ${s.tick - tick0}`);
    const dz = s.player.z - start.z;
    check('hero moved forward about 6.15 m in 1 s (6.5 m/s after the ramp)', dz > 6.0 && dz < 6.5 && Math.abs(s.player.x - start.x) < 0.05, `dz=${fmt(dz)} dx=${fmt(s.player.x - start.x)}`);
    check('run speed is 6.5 m/s', near(s.player.speed, 6.5, 1e-3), fmt(s.player.speed));
    check('running does not cost stamina', s.player.stamina === 100, s.player.stamina);

    // ---- walls ----------------------------------------------------------------------------------
    await ft(() => window.__FT__.step(5));
    s = await snap();
    const zWall = s.player.z;
    check('hero is stopped at the south wall / entrance (inner face z = 14)', zWall > 12.5 && zWall < 14 - 0.3, `z=${fmt(zWall)}`);
    check('hero reports touching a wall', s.player.touchingWall === true);
    await ft(() => window.__FT__.step(2));
    s = await snap();
    check('pushing on does not get through', near(s.player.z, zWall, 1e-3), `z=${fmt(s.player.z)}`);
    check('entrance doors stay shut for the hero', s.floor.doors['door-main'] && s.floor.doors['door-main'].open === false, JSON.stringify(s.floor.doors['door-main']));

    await ft(() => {
      const f = window.__FT__;
      f.releaseAll();
      f.teleport(-15, 0, -Math.PI / 2);
      f.followCamera(-Math.PI / 2);
      f.hold('moveForward');
      f.step(4);
    });
    s = await snap();
    check('west wall (x = -20) stops the hero', s.player.x > -20 + 0.3 && s.player.x < -19.4 && s.player.touchingWall, `x=${fmt(s.player.x)}`);

    await ft(() => {
      const f = window.__FT__;
      f.releaseAll();
      f.teleport(0, -6, Math.PI);
      f.followCamera(Math.PI);
      f.hold('moveForward');
      f.step(3);
    });
    s = await snap();
    check('teller counter (z = -9) stops the hero', s.player.z > -9 + 0.3 && s.player.z < -8 && s.player.touchingWall, `z=${fmt(s.player.z)}`);

    const dashAtWall = await ft(() => {
      const f = window.__FT__;
      f.releaseAll();
      f.teleport(0, -6, Math.PI);
      f.step(3);
      f.press('dash');
      f.step(0.6);
      return f.snapshot().player.z;
    });
    check('a dash cannot tunnel through the counter', dashAtWall > -9 + 0.3, `z=${fmt(dashAtWall)}`);

    // ---- dash: 25 stamina, 18 m/s for 0.22 s, 1.2 s cooldown ---------------------------------------
    await ft(() => {
      const f = window.__FT__;
      f.releaseAll();
      f.teleport(0, 11, Math.PI);
      f.followCamera(Math.PI);
      f.step(8);
    });
    s = await snap();
    check('stamina regenerates to 100', s.player.stamina === 100, s.player.stamina);
    const zDash = s.player.z;
    const afterPress = await ft(() => {
      const f = window.__FT__;
      f.press('dash');
      f.stepTicks(1);
      return f.snapshot().player;
    });
    check('dash costs exactly 25 stamina', afterPress.stamina === 75, afterPress.stamina);
    check('dash is active and moves at 18 m/s', afterPress.isDashing && near(afterPress.speed, 18, 1e-3), `speed=${fmt(afterPress.speed)}`);
    check('dash gives invulnerability frames', afterPress.isInvulnerable === true);
    const dashEnd = await ft(() => {
      const f = window.__FT__;
      let n = 1;
      while (f.snapshot().player.isDashing && n < 60) {
        f.stepTicks(1);
        n++;
      }
      return { ticks: n, player: f.snapshot().player };
    });
    check('dash lasts 0.22 s (14 fixed steps)', dashEnd.ticks === 14, dashEnd.ticks);
    check('dash covers 18 x 0.22 = 3.96 m', near(zDash - dashEnd.player.z, 3.96, 1e-3), fmt(zDash - dashEnd.player.z));
    check('no stamina regeneration during the dash', dashEnd.player.stamina === 75, dashEnd.player.stamina);
    const second = await ft(() => {
      const f = window.__FT__;
      f.press('dash');
      f.step(0.5);
      const during = f.snapshot().player;
      f.step(0.6);
      const cooldown = f.snapshot().player.dashCooldownLeft;
      const before = f.snapshot().player.stamina;
      f.press('dash');
      f.stepTicks(1);
      return { during, cooldown, before, after: f.snapshot().player };
    });
    check('dash cooldown (1.2 s) blocks an early second dash', !second.during.isDashing && second.during.dashCooldownLeft > 0, fmt(second.during.dashCooldownLeft));
    check('dash is available again after the cooldown', second.cooldown === 0 && second.after.isDashing && near(second.before - second.after.stamina, 25, 1e-6), `cooldown=${second.cooldown} spent=${fmt(second.before - second.after.stamina)}`);
    const refused = await ft(() => {
      const f = window.__FT__;
      f.step(2);
      f.setVitals({ stamina: 24 });
      f.press('dash');
      f.stepTicks(1);
      return f.snapshot().player;
    });
    check('dash is refused below 25 stamina', !refused.isDashing && refused.stamina >= 24 && refused.stamina < 25, fmt(refused.stamina));

    // ---- sprint: x1.45, 20 stamina per second; regeneration 15 per second -----------------------------
    await ft(() => {
      const f = window.__FT__;
      f.releaseAll();
      f.teleport(0, 11, Math.PI);
      f.followCamera(Math.PI);
      f.step(8);
    });
    const sprint = await ft(() => {
      const f = window.__FT__;
      const z0 = f.snapshot().player.z;
      f.hold('moveForward');
      f.hold('sprint');
      f.step(1);
      const a = f.snapshot().player;
      f.step(1);
      const b = f.snapshot().player;
      f.release('sprint');
      f.release('moveForward');
      f.step(1);
      const c = f.snapshot().player;
      f.step(1);
      const d = f.snapshot().player;
      return { z0, a, b, c, d };
    });
    check('sprint drains 20 stamina per second', near(sprint.a.stamina, 80, 1e-6) && near(sprint.b.stamina, 60, 1e-6), `${fmt(sprint.a.stamina)}, ${fmt(sprint.b.stamina)}`);
    check('sprint speed is 6.5 x 1.45 = 9.425 m/s', sprint.a.isSprinting && near(sprint.a.speed, 9.425, 1e-3), fmt(sprint.a.speed));
    check('stamina regenerates 15 per second when not sprinting', near(sprint.c.stamina, 75, 1e-6) && near(sprint.d.stamina, 90, 1e-6), `${fmt(sprint.c.stamina)}, ${fmt(sprint.d.stamina)}`);
    const low = await ft(() => {
      const f = window.__FT__;
      f.releaseAll();
      f.teleport(0, 11, Math.PI);
      f.followCamera(Math.PI);
      f.step(1);
      f.setVitals({ stamina: 4 });
      f.hold('moveForward');
      f.hold('sprint');
      f.step(0.05);
      const early = f.snapshot().player;
      f.releaseAll();
      // Run dry while sprinting: the sprint stops at 5 and resumes only from 20 while the key stays held.
      f.teleport(0, 11, Math.PI);
      f.step(1);
      f.setVitals({ stamina: 8 });
      f.hold('moveForward');
      f.hold('sprint');
      f.stepTicks(2);
      const sprinting = f.snapshot().player;
      f.step(0.5);
      const dry = f.snapshot().player;
      f.setVitals({ stamina: 21 });
      f.stepTicks(2);
      const again = f.snapshot().player;
      f.releaseAll();
      return { early, sprinting, dry, again };
    });
    check('sprint needs more than 5 stamina', low.early.isSprinting === false && low.early.speed > 1 && low.early.stamina < 5, `sprinting=${low.early.isSprinting} speed=${fmt(low.early.speed)} stamina=${fmt(low.early.stamina)}`);
    check('sprint stops when stamina runs down to 5', low.sprinting.isSprinting === true && low.dry.isSprinting === false && low.dry.stamina < 20 && near(low.dry.speed, 6.5, 1e-3), `stamina=${fmt(low.dry.stamina)} speed=${fmt(low.dry.speed)}`);
    check('a held sprint resumes from 20 stamina', low.again.isSprinting === true, `stamina=${fmt(low.again.stamina)}`);
    await shot('e2e-gameplay');

    // ---- debug API: the rest of what the brief asks for -------------------------------------------
    const api = await ft(() => {
      const f = window.__FT__;
      f.teleport(3, 3, 0);
      const tele = f.snapshot().player;
      f.grantXp(100);
      const lvl = f.snapshot().player.level;
      // An item id of this test alone: what the hero carries at the start depends on the registered gadgets.
      const cups = f.grantItem('smoke-token', 2);
      const inv = f.snapshot().player.inventory;
      const enemy = f.spawnEnemy('thug');
      const list = f.list();
      f.setState('UpgradeHub');
      const hub = f.snapshot().state;
      const frozen = f.step(1);
      f.gotoFloor('lobby');
      const back = f.snapshot();
      return { tele: { x: tele.x, z: tele.z }, lvl, cups, inv, enemy, list, hub, frozen, back: { state: back.state, floor: back.floor && back.floor.id, tick: back.tick }, actions: f.actions.length, version: f.version };
    });
    check('teleport places the hero', near(api.tele.x, 3, 1e-9) && near(api.tele.z, 3, 1e-9), JSON.stringify(api.tele));
    check('grantXp(100) reaches level 2', api.lvl === 2, api.lvl);
    check('grantItem adds inventory items', api.cups === 2 && api.inv['smoke-token'] === 2, JSON.stringify(api.inv));
    check('spawnEnemy returns the id of the new enemy', typeof api.enemy === 'number' && api.list.enemies.includes('thug'), api.enemy);
    check('list() names floors, states and screens', api.list.floors.includes('lobby') && api.list.states.includes('ActionMode') && api.list.screens.includes('main-menu'));
    check('setState jumps to a game state and non-simulated states do not step', api.hub === 'UpgradeHub' && api.frozen === 0, `${api.hub} / ${api.frozen}`);
    check('gotoFloor loads a floor into ActionMode', api.back.state === 'ActionMode' && api.back.floor === 'lobby', JSON.stringify(api.back));
    check('debug API exposes the action names', api.actions >= 15, api.actions);

    // ---- pause through input, resume through the UI ------------------------------------------------
    await ft(() => {
      const f = window.__FT__;
      f.releaseAll();
      f.press('pause');
      f.stepTicks(1);
    });
    await page.waitForSelector('[data-screen="pause"] [data-action="resume"]', { state: 'visible', timeout: 5000 });
    s = await snap();
    check('pause action opens the pause screen', s.state === 'Paused' && s.ui.screens.includes('pause'), `${s.state} ${s.ui.screens.join(',')}`);
    check('nothing simulates while paused', (await ft(() => window.__FT__.step(1))) === 0);
    await page.click('[data-screen="pause"] [data-action="resume"]');
    s = await snap();
    check('Resume returns to ActionMode', s.state === 'ActionMode', s.state);

    // ---- a moment of real time: the realtime loop must run cleanly too -------------------------------
    const tickBefore = s.tick;
    await ft(() => window.__FT__.resume());
    await page.waitForFunction((t) => window.__FT__.snapshot().tick > t + 5, tickBefore, { timeout: 20000 });
    check('realtime loop advances the simulation after resume()', true);
    await ft(() => window.__FT__.pause());

    // ---- back to the menu ------------------------------------------------------------------------------
    await ft(() => {
      const f = window.__FT__;
      f.press('pause');
      f.stepTicks(1);
    });
    await page.waitForSelector('[data-screen="pause"] [data-action="menu"]', { state: 'visible', timeout: 5000 });
    await page.click('[data-screen="pause"] [data-action="menu"]');
    s = await snap();
    check('pause menu leads back to the main menu', s.state === 'MainMenu' && s.ui.screens.includes('main-menu'), s.state);
    await page.click(PLAY);
    s = await snap();
    check('a second run starts cleanly at the spawn with full bars', s.state === 'ActionMode' && near(s.player.z, start.z, 1e-6) && s.player.stamina === 100 && s.player.health === 100, `z=${fmt(s.player.z)}`);
  } catch (error) {
    check('test script completed', false, String(error && error.stack ? error.stack : error));
  }

  check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | ') || undefined);
  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | ') || undefined);
  check('no network requests at runtime', requests.length === 0, requests.slice(0, 5).join(' | ') || undefined);
  check('no alert/confirm/prompt dialogs', dialogs.length === 0, dialogs.join(',') || undefined);

  await browser.close();
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
