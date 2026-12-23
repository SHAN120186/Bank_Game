// Plays the whole week in headless Chromium through the debug hooks and takes screenshots.
// Usage: node tests/e2e/play.cjs [outDir]
const { chromium } = require('playwright');
const { servePage } = require('./serve.cjs');
const path = require('path');
const fs = require('fs');

(async () => {
  const out = process.argv[2] || path.join(__dirname, '..', '..', 'dist', 'shots');
  fs.mkdirSync(out, { recursive: true });
  const url = await servePage();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { if (r.url() !== url && !r.url().startsWith('data:')) errors.push('external request: ' + r.url()); });
  await page.goto(url);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, '00-title.png') });
  await page.evaluate((k) => window.__BANK__.timeScale(k), Number(process.env.TS || 30));
  const shotAt = new Set();
  const want = { morning: 'morning', shift: 'shift', reconcile: 'reconcile', results: 'results', build: 'build', final: 'final' };
  let steps = 0;
  let last = '';
  for (; steps < 5000; steps++) {
    const scr = await page.evaluate(() => window.__BANK__.screen());
    const st = await page.evaluate(() => { const s = window.__BANK__.state(); return s ? s.day : 0; });
    const key = scr + st;
    if (want[scr] && !shotAt.has(key) && (st === 1 || st === 5 || scr === 'final')) {
      shotAt.add(key);
      await page.waitForTimeout(scr === 'shift' ? 2500 : 300);
      await page.screenshot({ path: path.join(out, `d${st}-${scr}.png`) });
    }
    if (scr === 'final') break;
    const r = await page.evaluate(() => window.__BANK__.step());
    if (r !== last) { last = r; if (process.env.TRACE) console.log(scr, st, r, await page.evaluate(() => window.__BANK__.clock())); }
    const wait = ['feed', 'recount', 'torn', 'accept'].includes(r) ? 1300 : r === 'wait' || r === 'morning-wait' || r === 'reconcile-wait' ? 250 : 60;
    await page.waitForTimeout(wait);
    if (r === 'accept' || r === 'pocket') {
      // the count widget needs its machine animation: click the visible buttons instead
    }
  }
  // the tester's report must open on the final screen and carry the whole week
  await page.click('[data-test="report"]');
  const report = await page.inputValue('[data-test="report-text"]');
  if (!report.includes('День 5 —') || !report.includes('Экзамен')) errors.push('report incomplete:\n' + report.slice(0, 400));
  await page.screenshot({ path: path.join(out, 'final-report.png') });
  await page.waitForTimeout(420); // a dialog that has just opened ignores the second half of a double tap
  await page.click('[data-test="report-close"]');
  const final = await page.evaluate(() => window.__BANK__.state());
  console.log(JSON.stringify({ steps, screen: await page.evaluate(() => window.__BANK__.screen()), day: final.day, stars: final.stars, fund: final.fund, rank: final.rank, exam: final.examScore, history: final.history, errors }, null, 1));
  await browser.close();
  if (errors.length) process.exit(1);
})();
