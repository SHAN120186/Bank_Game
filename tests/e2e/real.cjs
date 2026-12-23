// Plays the whole week the way a person does: real taps, clicks or keys on the visible buttons.
// (play.cjs drives the game through debug hooks and never touches the widgets.)
//
//   node tests/e2e/real.cjs [outDir]
//   MODE=touch|mouse|keys   how to press (default touch)
//   VIEW=390x844            screen size
//   WRONG=0.3               share of deliberately wrong answers (default 0: a perfect player)
//   PRESET=normal|small|large   morning set of notes
//   SEED=1                  same week every time
//   START=1 DAYS=5          first and last day to play (days can run side by side)
//   GIVEUP=1                do not look for the evening difference, close the day with it
const { chromium } = require('playwright');
const { startAt } = require('./save.cjs');
const path = require('path');
const fs = require('fs');

const out = process.argv[2] || path.join(__dirname, '..', '..', 'dist', 'real');
const MODE = process.env.MODE || 'touch';
const [W, H] = (process.env.VIEW || '390x844').split('x').map(Number);
const WRONG = Number(process.env.WRONG || 0);
const PRESET = process.env.PRESET || 'normal';
const SEED = Number(process.env.SEED || 1);
const START = Number(process.env.START || 1);
const DAYS = Number(process.env.DAYS || 5);
const GIVEUP = !!process.env.GIVEUP;
const FILE = process.env.FILE || path.join(__dirname, '..', '..', 'dist', 'index.html');

let rs = SEED * 7919 + 13;
const rnd = () => ((rs = (rs * 1103515245 + 12345) % 2147483648) / 2147483648);
const T = (id) => `[data-test="${id}"]`;
const digits = (s) => (s || '').replace(/\D/g, '');

/** Runs in the page: what would annoy a person on this screen. */
function audit() {
  const bad = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const panel = document.querySelector('.panel');
  const pr = panel.getBoundingClientRect();
  const name = (el) => (el.getAttribute('data-test') || el.className || el.tagName).toString().slice(0, 40);
  if (document.documentElement.scrollWidth > vw + 1) bad.push('page scrolls sideways');
  if (panel.scrollWidth > panel.clientWidth + 1) bad.push('panel scrolls sideways');
  const main = panel.querySelector('.btn.primary');
  if (main) {
    const r = main.getBoundingClientRect();
    if (r.bottom > Math.min(vh, pr.bottom) + 1 || r.top < pr.top - 1) bad.push(`main button out of sight: ${name(main)}`);
  }
  for (const el of panel.querySelectorAll('button, .bubble, .val, .rule, .source, .field, td, .toast')) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    if (r.right > vw + 1 || r.left < -1) bad.push(`sticks out: ${name(el)}`);
    if (el.scrollWidth > el.clientWidth + 2 && el.tagName !== 'SPAN') bad.push(`text does not fit: ${name(el)}`);
  }
  for (const el of panel.querySelectorAll('button:not([disabled]):not(.tray-item)')) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue; // hidden
    if (r.width < 40 || r.height < 36) bad.push(`small target ${Math.round(r.width)}x${Math.round(r.height)}: ${name(el)}`);
  }
  // the bar at the bottom floats over the list: what matters must not hide behind it
  const dock = panel.querySelector('.actions.dock');
  const floor = Math.min(vh, pr.bottom, dock ? dock.getBoundingClientRect().top : Infinity);
  const first = dock && dock.classList.contains('ask') ? null : panel.querySelector('.cat');
  if (first && first.getBoundingClientRect().bottom > floor + 1) bad.push('the first row of the shop hides behind the button');
  const replay = panel.querySelector('.replay');
  if (replay) {
    const r = replay.getBoundingClientRect();
    if (r.bottom > floor + 1 || r.top < pr.top - 1) bad.push(`the replay is out of sight (${Math.round(r.top)}..${Math.round(r.bottom)} of ${Math.round(floor)})`);
  }
  const client = panel.querySelector('.client');
  if (client && (client.getBoundingClientRect().top < pr.top - 1 || client.getBoundingClientRect().bottom > pr.bottom + 1)) bad.push('the client is out of sight');
  const top = document.querySelector('.topbar').getBoundingClientRect();
  if (top.height > 62) bad.push(`top bar is ${Math.round(top.height)} px high`);
  return { bad: [...new Set(bad)], scroll: Math.max(0, panel.scrollHeight - panel.clientHeight), hall: Math.round(document.querySelector('.hall-wrap').getBoundingClientRect().height) };
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const touch = MODE === 'touch';
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
  await ctx.addInitScript((s) => {
    let v = s;
    Math.random = () => ((v = (v * 16807) % 2147483647) / 2147483647);
  }, SEED * 101 + 7);
  if (START > 1) await startAt(ctx, START, SEED * 977);
  const page = await ctx.newPage();
  const errors = [];
  const layout = {};
  const seen = new Set();
  page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
  page.on('pageerror', (e) => errors.push('page error: ' + e));
  page.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) errors.push('external request: ' + r.url()); });
  await page.goto('file://' + path.resolve(FILE));
  await page.waitForTimeout(400);

  const bank = (f, a) => page.evaluate(([name, arg]) => window.__BANK__[name](arg), [f, a]);
  const has = (sel) => page.evaluate((s) => { const b = document.querySelector(s); return !!b && !b.disabled; }, sel);
  const press = async (sel) => (touch ? page.tap(sel, { timeout: 4000 }) : page.click(sel, { timeout: 4000 }));
  const key = (k) => page.keyboard.press(k);
  const settle = () => page.waitForTimeout(270); // a new screen ignores taps for a quarter of a second
  const look = async (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    await page.waitForTimeout(120);
    layout[id] = await page.evaluate(audit);
    await page.screenshot({ path: path.join(out, `${id}.png`) });
  };
  const fail = async (msg) => {
    errors.push(msg);
    await page.screenshot({ path: path.join(out, `error-${errors.length}.png`) });
  };

  const stats = { clients: 0, mistakes: 0, topUps: 0, recon: [], built: [] };
  let idle = 0;
  const t0 = Date.now();

  /** One step at the window, by hand. */
  async function serve(sol) {
    const wrong = rnd() < WRONG && same === 0; // after "the system refuses" even a careless player looks again
    if (wrong) stats.mistakes++;
    await look(`${sol.op}-${sol.step}`);
    if (sol.step === 'greet') {
      const langs = ['uz', 'ru', 'en'];
      const l = wrong ? langs[(langs.indexOf(sol.arg) + 1) % 3] : sol.arg;
      return MODE === 'keys' ? key(String(langs.indexOf(l) + 1)) : press(T(`greet-${l}`));
    }
    if (sol.step === 'countIn') {
      if (await has(T('feed'))) {
        await (MODE === 'keys' ? key(' ') : press(T('feed')));
        await page.waitForSelector(`${T('accept')}, ${T('pocket-return')}`, { timeout: 4000 });
        await look(`${sol.op}-counted${(await has(T('accept'))) ? '' : '-pocket'}`);
      }
      if (await has(T('pocket-return'))) {
        await (MODE === 'keys' ? key(wrong ? '2' : '1') : press(T(wrong ? 'pocket-add' : 'pocket-return')));
        await page.waitForSelector(T('accept'), { timeout: 4000 });
        await settle();
      }
      return MODE === 'keys' ? key('Enter') : press(T('accept'));
    }
    if (sol.step === 'enter') {
      let v = String(sol.arg);
      if (wrong) v = sol.op === 'deposit' || sol.op === 'withdraw' ? String(Number(v) + (rnd() < 0.5 ? 50000 : -50000)) : v.slice(0, -1) + ((Number(v.slice(-1)) + 1) % 10);
      if (Number(v) <= 0) v = String(sol.arg);
      // a refused sum stays in the field: wipe it before typing again
      for (let left = digits(await page.textContent(T('field'))).length; left > 0; left--) await (MODE === 'keys' ? key('Backspace') : press('[data-key="⌫"]'));
      if (MODE === 'keys') await page.keyboard.type(v);
      else for (let i = 0; i < v.length; ) {
        const three = v.slice(i, i + 3) === '000' && i > 0 && (await has('[data-key="000"]'));
        await press(`[data-key="${three ? '000' : v[i]}"]`);
        i += three ? 3 : 1;
      }
      const shown = digits(await page.textContent(T('field')));
      if (shown !== v) await fail(`typed ${v}, the field shows ${shown}`);
      await look(`${sol.op}-typed-${v.length === 8 && sol.op === 'utility' ? 'account' : 'sum'}`);
      return MODE === 'keys' ? key('Enter') : press(T('enter-ok'));
    }
    if (sol.step === 'check') {
      const n = await page.locator('.check-row').count();
      let row = sol.arg;
      if (wrong) row = row === null ? Math.floor(rnd() * n) : null;
      if (row !== null) {
        await (MODE === 'keys' ? key(String(row + 1)) : press(T(`row-${row}`)));
        if (!/не сходится/i.test(await page.textContent(T('check-ok')))) await fail('a flagged row did not change the button');
        await look(`${sol.op}-check-flag`);
      }
      return MODE === 'keys' ? key('Enter') : press(T('check-ok'));
    }
    if (sol.step === 'choose') return MODE === 'keys' ? key(wrong ? '2' : '1') : press(T(`opt-${wrong ? 1 : 0}`));
    if (sol.step === 'talk') {
      const pick = wrong ? 1 + Math.floor(rnd() * 2) : 0;
      if (MODE !== 'keys') return press(T(`talk-${pick}`));
      const order = await page.$$eval('[data-test^="talk-"]', (bs) => bs.map((b) => b.getAttribute('data-test')));
      return key(String(order.indexOf(`talk-${pick}`) + 1));
    }
    if (sol.step === 'payout') {
      let target = Number(digits((await page.textContent('.tray-total')).split('/')[1]));
      const stock = await page.$$eval('[data-denom]', (cs) => cs.map((c) => [Number(c.dataset.denom), Number(c.querySelector('.stock').textContent)]));
      if (stock.some(([, n]) => n < 0)) await fail('negative stock: ' + JSON.stringify(stock));
      if (wrong) target = Math.max(1000, target + (rnd() < 0.5 ? 1 : -1) * [1000, 5000, 50000, 200000][Math.floor(rnd() * 4)]);
      let by = 1;
      let rest = target;
      for (const [d, have] of stock) {
        let n = Math.min(have, Math.floor(rest / d));
        rest -= n * d;
        while (n > 0) {
          const step = n >= 10 ? 10 : 1;
          if (by !== step) await press(T(`by-${step}`));
          by = step;
          await press(`[data-denom="${d}"]`);
          n -= step;
        }
      }
      const got = Number(digits((await page.textContent('.tray-total')).split('/')[0]));
      if (got !== target) await fail(`tray ${got} instead of ${target}, stock ${JSON.stringify(stock)}`);
      await look(`${sol.op}-tray`);
      return MODE === 'keys' ? key('Enter') : press(T('give'));
    }
    throw new Error('unknown step ' + JSON.stringify(sol));
  }

  let guard = 0;
  let prev = '';
  let same = 0;
  while (guard++ < 6000) {
    const scr = await bank('screen');
    const st = await bank('state');
    const day = st ? st.day : 0;
    if (scr === 'title') { await look('title'); await press(T(START > 1 ? 'continue' : 'new')); await settle(); continue; }
    if (scr === 'morning') {
      await look(`d${day}-morning`);
      if (await has(T('pw-change'))) { await press(T('pw-change')); await settle(); continue; }
      if (await has(T('torn-count'))) { await press(T('torn-count')); await page.waitForSelector(T('torn-act'), { timeout: 4000 }); await look(`d${day}-torn`); await press(T('torn-act')); await settle(); continue; }
      if (PRESET !== 'normal') await press(T(`preset-${PRESET}`));
      await (MODE === 'keys' ? key('Enter') : press(T('open')));
      await settle();
      continue;
    }
    if (scr === 'shift') {
      if (await has(T('lunch-ok'))) { await look(`d${day}-lunch`); await settle(); await (MODE === 'keys' ? key('Enter') : press(T('lunch-ok'))); await settle(); continue; }
      if (await has(T('result-ok'))) { await look('result'); await (MODE === 'keys' ? key('Enter') : press(T('result-ok'))); stats.clients++; await settle(); continue; }
      const sol = await bank('solution');
      if (sol.step === 'shift') {
        if (await has(T('next'))) {
          await look(`d${day}-next`);
          await bank('timeScale', 1);
          // the lunch break may begin at this very moment and take the button away
          await (MODE === 'keys' ? key('Enter') : press(T('next')).catch(async (e) => {
            if (!(await has(T('lunch-ok')))) throw e;
            console.log(`day ${day}: the lunch break took the "next" button away`);
          }));
          await settle();
          idle = 0;
        }
        else { await bank('timeScale', 25); await page.waitForTimeout(60); if (++idle > 600) { await fail('nobody comes'); break; } }
        continue;
      }
      if (!sol.action) { await page.waitForTimeout(50); continue; } // finished, or the screen has just changed
      const mark = JSON.stringify(sol) + (await page.textContent('.panel')).length;
      same = mark === prev ? same + 1 : 0;
      prev = mark;
      if (same > 8) { await fail('stuck on ' + JSON.stringify(sol)); break; }
      await serve(sol);
      await settle();
      continue;
    }
    if (scr === 'reconcile') {
      await look(`d${day}-reconcile`);
      await settle();
      await (MODE === 'keys' ? key('Enter') : press(T('recount')));
      await page.waitForSelector(`${T('to-results')}, ${T('not-found')}`, { timeout: 5000 });
      const diff = await bank('diff');
      const vault = await page.$$eval('.jline', (ls) => ls.filter((l) => /Купюры из хранилища/.test(l.textContent)).length);
      stats.topUps += vault;
      if (diff === 0) { await look('recount-ok'); await settle(); await (MODE === 'keys' ? key('Enter') : press(T('to-results'))); stats.recon.push('0'); await settle(); continue; }
      await look('recount-diff');
      if (GIVEUP) {
        await settle();
        await press(T('not-found'));
        await look('recount-giveup');
        if ((await bank('screen')) !== 'reconcile') await fail('one press closed the day with a shortage');
        await page.waitForTimeout(750);
        await press(T('not-found'));
        stats.recon.push(`${diff} given up`);
        await settle();
        continue;
      }
      let finds = 0;
      let lit = false;
      for (let guard = 0; guard < 12 && !(await has(T('to-results'))); guard++) {
        await settle();
        let lines = await page.$$eval('.jline:not(.done)', (ls) => ls.map((l) => l.getAttribute('data-test')));
        if (!lit && (await has(T('visor-lines')))) {
          lit = true;
          await press(T('visor-lines'));
          await look('recount-visor');
          lines = await page.$$eval('.jline.hl', (ls) => ls.map((l) => l.getAttribute('data-test'))); // one of these must be it
        }
        let found = false;
        for (const l of lines) {
          await press(T(l));
          if (await has(T('fix'))) { found = true; break; }
          await look('recount-line-ok');
        }
        if (!found) { await fail(`difference ${diff}: nothing found in ${lines.length} lines after ${finds} finds`); break; }
        finds++;
        await look(`recount-found-${finds}`);
        await press(T('fix'));
      }
      stats.recon.push(`${diff} found in ${finds}`);
      if (!(await has(T('to-results')))) { await page.waitForTimeout(700); await press(T('not-found')); await page.waitForTimeout(750); await press(T('not-found')); await settle(); continue; }
      await look('recount-all-found');
      await settle();
      await (MODE === 'keys' ? key('Enter') : press(T('to-results')));
      await settle();
      continue;
    }
    if (scr === 'results') { await look(`d${day}-results`); await (MODE === 'keys' ? key('Enter') : press(T('results-ok'))); await settle(); continue; }
    if (scr === 'evening') { await look(`d${day}-evening`); await (MODE === 'keys' ? key('Enter') : press(T('evening-ok'))); await settle(); continue; }
    if (scr === 'build') {
      await look(`d${day}-build`);
      const cell = async (x, y) => {
        const p = await page.evaluate(([cx, cy]) => {
          const r = document.querySelector('canvas.hall').getBoundingClientRect();
          const tile = Math.min(r.width / 12.6, r.height / 10.3);
          return { x: r.left + (r.width - tile * 12) / 2 + (cx + 0.5) * tile, y: r.top + (r.height - tile * 10.3) / 2 + tile * 1.6 + (cy + 0.5) * tile };
        }, [x, y]);
        return touch ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y);
      };
      const buy = day === 1 ? [['lamp'], ['plant', 2, 3]] : [['chair', 3 + ((day * 2) % 8 > 3 ? 4 : 0), 1 + (day % 4)]];
      for (const [id, x, y] of buy) {
        const before = await bank('state');
        if (await page.evaluate((s) => document.querySelector(s)?.classList.contains('dis'), T(`cat-${id}`))) continue;
        await press(T(`cat-${id}`));
        await page.waitForTimeout(60);
        await look(`d${day}-build-picked${x === undefined ? '-lamp' : ''}`);
        if (x === undefined) { await settle(); await press(T('buy')); }
        else await cell(x, y);
        await page.waitForTimeout(80);
        const after = await bank('state');
        if (after.layout.length !== before.layout.length + 1 || after.fund >= before.fund) await fail(`day ${day}: buying ${id} did not work`);
        else stats.built.push(id);
        await settle();
      }
      await look(`d${day}-build-done`);
      if (day >= DAYS && DAYS < 5) break;
      await press(T('build-done'));
      await settle();
      continue;
    }
    if (scr === 'final') break;
  }
  const scr = await bank('screen');
  if (scr === 'final') {
    await look('final');
    await press(T('report'));
    const report = await page.inputValue(T('report-text'));
    fs.writeFileSync(path.join(out, 'report.txt'), report);
    if (!report.includes('День 5:') || !report.includes('Экзамен')) await fail('the report is incomplete');
    layout['report'] = await page.evaluate(audit);
    await page.screenshot({ path: path.join(out, 'final-report.png') });
    await press(T('report-close'));
    if (START === 1 && !report.includes('День 1:')) await fail('the report lost day 1');
  } else if (DAYS === 5) await fail(`the week did not finish, last screen: ${scr}`);
  const st = await bank('state');
  const summary = { mode: MODE, view: `${W}x${H}`, seed: SEED, wrong: WRONG, preset: PRESET, seconds: Math.round((Date.now() - t0) / 1000), screen: scr, day: st.day, stars: Math.round(st.stars * 100) / 100, exam: st.examScore, fund: st.fund, ...stats, history: st.history.map((d) => `d${d.day}: ${d.served} served, ${d.left} left, diff ${d.diff}${d.found ? ' found' : ''}`), errors };
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ ...summary, layout }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
  const issues = Object.entries(layout).filter(([, v]) => v.bad.length);
  console.log(issues.length ? 'LAYOUT:\n' + issues.map(([k, v]) => `  ${k} (scroll ${v.scroll}): ${v.bad.join('; ')}`).join('\n') : 'LAYOUT: ok on every screen');
  console.log('SCROLL:', Object.entries(layout).filter(([, v]) => v.scroll > 0).map(([k, v]) => `${k} ${v.scroll}`).join(', ') || 'none');
  await browser.close();
  if (errors.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(2); });
