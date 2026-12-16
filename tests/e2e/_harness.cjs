/*
 * Shared set-up for end-to-end scripts: the BUILT game (dist/index.html) in headless Chromium with
 * software WebGL, plus the guards every script must hold the game to (no console error, no page
 * error, no network request, no dialog).
 *
 *   const { openGame } = require('./_harness.cjs');
 *   (async () => {
 *     const t = await openGame();              // booted, on the main menu
 *     try {
 *       await t.play();                        // Play through the menu, simulation under script control
 *       await t.ft(() => window.__FT__.step(1));
 *       t.check('the hero is in the fight', (await t.snap()).state === 'ActionMode');
 *     } catch (error) {
 *       t.fail(error);
 *     }
 *     await t.finish();                        // guards, summary, exit code
 *   })();
 *
 * The simulation is driven only through window.__FT__ (never through wall-clock time), so every
 * number a script reads is exact and repeatable.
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
/** Every screen root carries data-screen="<id>"; the Play button of the main menu carries data-action="play". */
const PLAY = '[data-screen="main-menu"] [data-action="play"]';
const CHROMIUM_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

/**
 * Opens the built game and waits until it has booted.
 *
 * options.viewport   default { width: 1280, height: 720 }
 * options.context    extra Playwright context options (hasTouch, isMobile, deviceScaleFactor, ...)
 * options.query      URL query string, e.g. 'quality=low'
 * options.hash       URL fragment without '#', e.g. launch parameters a host shell passes that way
 * options.init       a function (or script text) run in the page before any game code, with
 *                    options.initArg as its argument: the place to fake a host bridge
 *                    (window.SomeHostProxy = ...) or a browser API before the game looks for it
 * options.shots      directory for t.shot(name); default: the FT_E2E_SHOTS environment variable
 */
async function openGame(options = {}) {
  if (!fs.existsSync(DIST)) {
    console.error(`dist/index.html is missing (${DIST}). Run "npm run build" first.`);
    process.exit(1);
  }
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
  const context = await browser.newContext({ viewport: options.viewport ?? { width: 1280, height: 720 }, ...(options.context ?? {}) });
  const page = await context.newPage();
  const shotDir = options.shots ?? process.env.FT_E2E_SHOTS ?? '';

  const results = [];
  let failed = 0;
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

  function check(name, ok, detail) {
    results.push({ name, ok: !!ok, detail });
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  [${detail}]` : ''}`);
  }

  const t = {
    browser,
    page,
    check,
    /** Runs a function inside the page: t.ft(() => window.__FT__.snapshot().tick). */
    ft: (fn, arg) => page.evaluate(fn, arg),
    snap: () => page.evaluate(() => window.__FT__.snapshot()),
    /** Advances exactly n fixed simulation steps. */
    ticks: (n) => page.evaluate((k) => window.__FT__.stepTicks(k), n),
    /** Lets the browser draw n frames (DOM and canvas catch up with the simulation). */
    frames: (n = 2) =>
      page.evaluate(
        (k) =>
          new Promise((resolve) => {
            const next = (left) => (left <= 0 ? resolve(true) : requestAnimationFrame(() => next(left - 1)));
            next(k);
          }),
        n,
      ),
    /**
     * Presses Play in the main menu and takes the clock: real time no longer drives the
     * simulation, the script does (ticks / __FT__.step). With `arcade` (default true) the
     * foundation's arcade flow is pinned first, so the run starts straight in ActionMode whatever
     * flow director the game ships; `waves: false` (default) holds the floor's waves back and
     * `bare: true` (default) keeps run-time dressing (colleagues, loot, routine props) off the floor.
     * Pass { arcade: false } to play the game's own flow, { bare: false } to test with the dressing.
     */
    async play({ arcade = true, waves = false, bare = true } = {}) {
      if (arcade) await page.evaluate((o) => window.__FT__.useArcadeFlow(o), { autoStartWaves: waves, bare });
      await page.click(PLAY);
      await page.evaluate(() => window.__FT__.pause());
    },
    /** Saves a 1280x720 screenshot when a shot directory is set; returns its path or null. */
    async shot(name) {
      if (!shotDir) return null;
      fs.mkdirSync(shotDir, { recursive: true });
      await page.evaluate(() => window.__FT__.render());
      const file = path.join(shotDir, `${name}.png`);
      await page.screenshot({ path: file });
      return file;
    },
    /** Records an exception of the script itself as a failed check. */
    fail(error) {
      check('test script completed', false, String(error && error.stack ? error.stack : error));
    },
    /** Checks the guards, prints the summary, closes the browser and ends the process. */
    async finish() {
      check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | ') || undefined);
      check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | ') || undefined);
      check('no network requests at runtime', requests.length === 0, requests.slice(0, 5).join(' | ') || undefined);
      check('no alert/confirm/prompt dialogs', dialogs.length === 0, dialogs.join(',') || undefined);
      await browser.close();
      console.log(`\n${results.length - failed}/${results.length} checks passed`);
      process.exit(failed === 0 ? 0 : 1);
    },
  };

  if (options.init) await page.addInitScript(options.init, options.initArg);
  await page.goto(pathToFileURL(DIST).href + (options.query ? `?${options.query}` : '') + (options.hash ? `#${options.hash}` : ''));
  await page.waitForFunction(() => window.__FT__ && (window.__FT__.ready || window.__FT__.error), null, { timeout: 90000 });
  const bootError = await page.evaluate(() => window.__FT__.error);
  check('game booted', bootError === null, bootError);
  if (bootError) await t.finish();
  return t;
}

module.exports = { openGame, loadPlaywright, DIST, PLAY, CHROMIUM_ARGS };
