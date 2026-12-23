// Things that broke once and that the bots (play.cjs, real.cjs) do not try: reloads, dialogs, keyboard focus, storage.
// Usage: node tests/e2e/checks.cjs [outDir]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const out = process.argv[2] || path.join(__dirname, '..', '..', 'dist', 'checks');
const URL = 'file://' + path.resolve(process.env.FILE || path.join(__dirname, '..', '..', 'dist', 'index.html'));
const T = (id) => `[data-test="${id}"]`;
fs.mkdirSync(out, { recursive: true });

const results = [];
const eq = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

(async () => {
  const browser = await chromium.launch();
  const open = async (opts = {}, init) => {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, ...opts });
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
    await page.goto(URL);
    await page.waitForTimeout(350);
    page.bank = (f, a) => page.evaluate(([n, x]) => window.__BANK__[n](x), [f, a]);
    page.tap2 = async (sel) => { await page.waitForTimeout(270); await page.click(sel, { timeout: 4000 }); };
    page.visible = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; }, sel);
    return page;
  };
  const steps = async (page, stop) => { // drive with the debug hook until stop(screen, solution)
    for (let i = 0; i < 4000; i++) {
      const scr = await page.bank('screen');
      const sol = await page.bank('solution');
      if (await stop(scr, sol)) return true;
      await page.bank('timeScale', scr === 'shift' && sol.step === 'shift' ? 30 : 1);
      await page.bank('step');
      await page.waitForTimeout(12);
    }
    return false;
  };
  const served = (page) => page.evaluate(() => { try { return JSON.parse(JSON.parse(localStorage.getItem('bank-teller-save-v1')).body).shift.results.length; } catch { return -1; } });

  const jobs = {
    async reloadMidShift() {
      const p = await open();
      await p.tap2(T('new'));
      await steps(p, async () => (await served(p)) >= 3);
      const before = await p.bank('state');
      await p.reload();
      await p.waitForTimeout(350);
      eq('mid-shift reload: the title offers to continue', await p.visible(T('continue')), true);
      await p.tap2(T('continue'));
      await p.waitForTimeout(200);
      eq('mid-shift reload: back in the shift, not in the morning', await p.bank('screen'), 'shift');
      eq('mid-shift reload: served clients are kept', await served(p), 3);
      await steps(p, (s) => s === 'results');
      eq('mid-shift reload: everyone of day 1 is served once', (await p.textContent('.card.results')).match(/Обслужено\s*(\d+)/)[1], '7');
      eq('mid-shift reload: same week', (await p.bank('state')).seed, before.seed);
      const fund = (await p.bank('state')).fund;
      await p.reload();
      await p.waitForTimeout(350);
      await p.tap2(T('continue'));
      await p.waitForTimeout(200);
      eq('reload on the results: evening of the same day, no replay', [await p.bank('screen'), (await p.bank('state')).day], ['evening', 1]);
      eq('reload on the results: the fund is not counted twice', (await p.bank('state')).fund, fund);
      eq('reload: no page errors', p.errors, []);
      await p.context().close();
    },
    async reloadEveningAndMorning() {
      const p = await open();
      await p.tap2(T('new'));
      await steps(p, (s) => s === 'build');
      await p.tap2(T('cat-lamp'));
      const fund = (await p.bank('state')).fund;
      await p.reload();
      await p.waitForTimeout(350);
      await p.tap2(T('continue'));
      await p.waitForTimeout(150);
      eq('reload while building: the lamp and the money stay', [(await p.bank('state')).fund, (await p.bank('state')).layout.some((x) => x.id === 'lamp')], [fund, true]);
      await steps(p, (s) => s === 'morning');
      eq('next morning is day 2', (await p.bank('state')).day, 2);
      await p.reload();
      await p.waitForTimeout(350);
      eq('the title names the day', (await p.textContent(T('continue'))).trim(), 'Продолжить · день 2');
      await p.tap2(T('continue'));
      await p.waitForTimeout(150);
      eq('reload in the morning: same morning', [await p.bank('screen'), (await p.bank('state')).day, (await p.bank('state')).fund], ['morning', 2, fund]);
      eq('evening reload: no page errors', p.errors, []);
      await p.context().close();
    },
    async dialogsAndKeys() {
      const p = await open();
      await p.waitForTimeout(270);
      await p.keyboard.press('Enter');
      await p.waitForTimeout(100);
      eq('Enter on the title starts the game', await p.bank('screen'), 'morning');
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'countIn');
      await p.waitForTimeout(300);
      await p.keyboard.press('Enter');
      await p.waitForSelector(`${T('accept')}, ${T('pocket-return')}`, { timeout: 4000 });
      if (await p.visible(T('pocket-return'))) await p.keyboard.press('1');
      await p.waitForSelector(T('accept'));
      await p.waitForTimeout(300);
      await p.keyboard.press('Enter');
      await p.waitForTimeout(100);
      eq('Enter feeds the machine and accepts the money', (await p.bank('solution')).step, 'enter');
      await p.keyboard.type('12');
      await p.click(T('note'));
      await p.waitForTimeout(80);
      await p.keyboard.type('код 345');
      const clock0 = await p.textContent('.clock');
      await p.waitForTimeout(2300);
      eq('the game waits while a note is open', await p.textContent('.clock'), clock0);
      eq('digits typed into the note stay in the note', [await p.inputValue(T('note-text')), await p.textContent(T('field'))], ['код 345', '12']);
      await p.click(T('note-save'));
      await p.waitForTimeout(80);
      eq('typed digits survive the note', await p.textContent(T('field')), '12');
      await p.keyboard.press('Backspace');
      await p.keyboard.press('Backspace');
      await p.keyboard.press('Enter');
      await p.waitForTimeout(80);
      eq('Enter on an empty field does nothing', (await p.bank('solution')).step, 'enter');
      await steps(p, (s) => s === 'results');
      await p.waitForTimeout(300);
      await p.click(T('report'));
      await p.focus(T('report-copy'));
      await p.keyboard.press('Enter');
      await p.waitForTimeout(150);
      eq('Enter on "copy" does not move the game behind the report', [await p.bank('screen'), await p.visible('.modal')], ['results', true]);
      eq('the note and its place are in the report', /Заметки игрока:\n {2}• день 1, смена, К-\d+ взнос, ввод суммы\/счёта: код 345/.test(await p.inputValue(T('report-text'))), true);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(80);
      eq('Escape closes the report', await p.visible('.modal'), false);
      eq('dialogs: no page errors', p.errors, []);
      await p.context().close();
    },
    async newPlayer() {
      const p = await open({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });
      await p.tap2(T('new'));
      await steps(p, (s) => s === 'results');
      await p.reload();
      await p.waitForTimeout(350);
      await p.tap2(T('new'));
      eq('"New game" over a save asks first', [await p.bank('screen'), /Точно\?/.test(await p.textContent(T('new')))], ['title', true]);
      await p.tap2(T('report'));
      await p.tap2(T('report-clear'));
      eq('"New player" asks first', await p.visible('.modal'), true);
      await p.tap2(T('report-clear'));
      await p.waitForTimeout(100);
      eq('"New player" wipes the save and the report', [await p.visible(T('continue')), await p.visible(T('report')), await p.evaluate(() => localStorage.length)], [false, false, 0]);
      eq('new player: no page errors', p.errors, []);
      await p.context().close();
    },
    async noStorage() { // private mode of some browsers: storage throws
      const p = await open({}, () => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }); });
      await p.tap2(T('new'));
      eq('without storage the day can still be played', await steps(p, (s) => s === 'results'), true);
      await p.waitForTimeout(300);
      await p.click(T('report'));
      eq('without storage the report still works', /День 1: обслужено 7/.test(await p.inputValue(T('report-text'))), true);
      eq('no storage: no page errors', p.errors, []);
      await p.context().close();
    },
    async brokenSave() {
      const p = await open({}, () => { localStorage.setItem('bank-teller-save-v1', '{"v":1,"c":5,"body":"{broken"}'); localStorage.setItem('bank-teller-playlog-v1', '[1,2'); });
      eq('a broken save is ignored', [await p.visible(T('new')), await p.visible(T('continue'))], [true, false]);
      await p.tap2(T('new'));
      eq('and a new game starts', await p.bank('screen'), 'morning');
      eq('broken save: no page errors', p.errors, []);
      await p.context().close();
    },
    async visorKeepsInput() {
      const p = await open();
      await p.tap2(T('new'));
      await steps(p, async (s, sol) => s === 'shift' && sol.step === 'enter' && (await p.bank('state')).day === 2);
      const right = (await p.bank('solution')).arg;
      await p.keyboard.type(right.slice(0, 1));
      await p.keyboard.press('v');
      await p.waitForTimeout(80);
      eq('the visor shows a hint in place and keeps the typed digits', [await p.visible('.hint'), (await p.textContent(T('field'))).replace(/\D/g, ''), (await p.textContent('.ghost')).replace(/\D/g, '')], [true, right.slice(0, 1), right]);
      const charge = await p.textContent(T('visor'));
      await p.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'м', code: 'KeyV', bubbles: true })));
      await p.waitForTimeout(80);
      eq('the visor key works on a Russian layout', (await p.textContent(T('visor'))) !== charge, true);
      eq('visor: no page errors', p.errors, []);
      await p.context().close();
    },
  };
  await Promise.all(Object.entries(jobs).map(([n, f]) => f().catch(async (e) => { results.push(false); console.log(`FAIL ${n}: ${String(e).split('\n')[0]}`); })));
  await browser.close();
  const bad = results.filter((r) => !r).length;
  console.log(bad ? `${bad} of ${results.length} checks failed` : `all ${results.length} checks passed`);
  process.exit(bad ? 1 : 0);
})();
