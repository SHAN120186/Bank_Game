// Things that broke once and that the bots (play.cjs, real.cjs) do not try: reloads, dialogs, keyboard focus, storage.
// Usage: node tests/e2e/checks.cjs [outDir] [filter]
const { chromium } = require('playwright');
const { startAt } = require('./save.cjs');
const { servePage } = require('./serve.cjs');
const path = require('path');
const fs = require('fs');

const out = process.argv[2] || path.join(__dirname, '..', '..', 'dist', 'checks');
const T = (id) => `[data-test="${id}"]`;
fs.mkdirSync(out, { recursive: true });

const results = [];
const eq = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

(async () => {
  const URL = await servePage();
  const browser = await chromium.launch();
  const PHONE = { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true };
  const open = async (opts = {}, init) => { // init: a script for the page, the number of the day to start with, or [day, seed]
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, ...opts });
    if (typeof init === 'number') await startAt(ctx, init, 4242 + init);
    else if (Array.isArray(init)) await startAt(ctx, ...init);
    else if (init) await ctx.addInitScript(init);
    return tab(ctx);
  };
  const tab = async (ctx) => { // one more tab with the same game
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
    await page.goto(URL);
    await page.waitForTimeout(350);
    page.bank = (f, a) => page.evaluate(([n, x]) => window.__BANK__[n](x), [f, a]);
    page.tap2 = async (sel) => { await page.waitForTimeout(420); await page.click(sel, { timeout: 4000 }); };
    page.ready = (sel) => page.evaluate((s) => { const b = document.querySelector(s); return !!b && !b.disabled; }, sel); // does not wait, unlike isEnabled
    page.visible = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; }, sel);
    return page;
  };
  const steps = async (page, stop) => { // drive with the debug hook until stop(screen, solution)
    for (const end = Date.now() + 50000; Date.now() < end; ) {
      const scr = await page.bank('screen');
      const sol = await page.bank('solution');
      if (await stop(scr, sol)) return true;
      await page.bank('timeScale', scr === 'shift' && sol.step === 'shift' ? 30 : 1);
      await page.bank('step');
      await page.waitForTimeout(12);
    }
    return false;
  };
  const digits = (t) => (t || '').replace(/\D/g, '');
  const middle = async (page, sel) => { const b = await page.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const doubleTap = async (page, sel, gap = 110) => { // the second tap lands in the same place, whatever is there by then
    await page.locator(sel).evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(420);
    const at = await middle(page, sel);
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForTimeout(gap);
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForTimeout(150);
  };
  const fingers = async (page) => { // raw touches: several fingers at once; touchEnd lists the fingers that go up
    const cdp = await page.context().newCDPSession(page);
    return (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  };
  // An iPhone, made by hand: it hears a finger where it is, but sends the click to the nearest button, up to 15 px away.
  // under: how far below the lower edge of the button the finger is (negative: on the button itself)
  const iphoneTap = (page, sel, under = -10) => page.evaluate(([q, dy]) => {
    const key = document.querySelector(q);
    const r = key.getBoundingClientRect();
    const [x, y] = [r.left + r.width / 2, r.bottom + dy];
    const send = (el, type, at) => el.dispatchEvent(new (type === 'click' ? MouseEvent : PointerEvent)(type, { bubbles: true, cancelable: true, clientX: x, clientY: at, detail: type === 'click' ? 1 : 0, pointerId: 1, pointerType: 'touch', isPrimary: true }));
    const under = document.elementFromPoint(x, y);
    send(under, 'pointerdown', y);
    send(under, 'pointerup', y);
    send(key, 'click', Math.min(y, r.bottom - 4));
  }, [sel, under]);
  // can the middle of it be seen (not under the client, the bar or the edge)?
  const inSight = (page, sel) => page.evaluate((q) => {
    const el = document.querySelector(q);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return [0.1, 0.5, 0.9].every((f) => { const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * f); return !!e && (el.contains(e) || (e.contains(el) && !!e.closest('#app > *'))) && !e.closest('.client, .topbar, .toasts'); });
  }, sel);
  const cell = (page, x, y) => page.evaluate(([cx, cy]) => {
    const r = document.querySelector('canvas.hall').getBoundingClientRect();
    const tile = Math.min(r.width / 12.6, r.height / 10.3);
    return { x: r.left + (r.width - tile * 12) / 2 + (cx + 0.5) * tile, y: r.top + (r.height - tile * 10.3) / 2 + tile * 1.6 + (cy + 0.5) * tile };
  }, [x, y]);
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
      const rich = (await p.bank('state')).fund;
      await p.tap2(T('cat-lamp'));
      await p.waitForTimeout(80);
      eq('one tap in the shop only asks', [(await p.bank('state')).fund, await p.visible(T('buy'))], [rich, true]);
      await p.tap2(T('buy'));
      await p.waitForTimeout(80);
      eq('the lamp is bought', (await p.bank('state')).fund, rich - 200000);
      await p.tap2(T('cat-lamp'));
      await p.tap2(T('return'));
      await p.waitForTimeout(80);
      eq('and can be returned the same evening', [(await p.bank('state')).fund, (await p.bank('state')).layout.some((x) => x.id === 'lamp')], [rich, false]);
      await p.tap2(T('cat-lamp'));
      await p.tap2(T('buy'));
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
      const p = await open(PHONE);
      await p.tap2(T('new'));
      await steps(p, (s) => s === 'results');
      await p.reload();
      await p.waitForTimeout(350);
      await p.tap2(T('new'));
      await p.tap(T('new')); // a double tap is not an answer
      await p.waitForTimeout(100);
      eq('"New game" over a save asks first, a double tap changes nothing', [await p.bank('screen'), /Точно\?/.test(await p.textContent(T('new'))), await p.visible(T('continue'))], ['title', true, true]);
      await p.tap2(T('report'));
      await p.tap2(T('report-clear'));
      await p.tap(T('report-clear'));
      await p.waitForTimeout(100);
      eq('"New player" asks first, a double tap changes nothing', [await p.visible('.modal'), await p.evaluate(() => localStorage.length)], [true, 2]);
      await p.waitForTimeout(750);
      await p.tap(T('report-clear'));
      await p.waitForTimeout(100);
      eq('"New player" wipes the save and the report: only a mark for the other tabs is left', [await p.visible(T('continue')), await p.visible(T('report')), await p.evaluate(() => Object.values(localStorage).map((v) => v.replace(/\d+/, 'N')))], [false, false, ['erased N']]);
      eq('new player: no page errors', p.errors, []);
      await p.context().close();
    },
    async firstMorning() { // the tab is closed before the doors have opened even once
      const p = await open(PHONE);
      await p.tap(T('mute'));
      await p.tap2(T('new'));
      await p.waitForTimeout(60);
      await p.reload();
      await p.waitForTimeout(350);
      eq('a game that has just begun is offered again', (await p.textContent(T('continue'))).trim(), 'Продолжить · день 1');
      eq('with its sound switched off', await p.isChecked(T('mute')), true);
      await p.tap(T('mute'));
      await p.tap2(T('continue'));
      await p.waitForTimeout(60);
      await p.reload();
      await p.waitForTimeout(350);
      eq('a box changed before "Продолжить" is remembered at once', await p.isChecked(T('mute')), false);
      await p.tap2(T('continue'));
      await steps(p, (s) => s === 'results');
      await p.waitForTimeout(300);
      await p.click(T('report'));
      const [file] = await Promise.all([p.waitForEvent('download'), p.waitForTimeout(450).then(() => p.click(T('report-download')))]);
      const saved = fs.readFileSync(await file.path(), 'utf8');
      eq('the downloaded report is a text file with the same report', [file.suggestedFilename(), saved.charCodeAt(0), saved.slice(1) === (await p.inputValue(T('report-text')))], ['kassa-otchet.txt', 0xfeff, true]);
      eq('the report counts one game, continued twice', (await p.inputValue(T('report-text'))).match(/игра начата заново.*/)[0], 'игра начата заново (раз): 0 · продолжена с сохранения (раз): 2');
      eq('first morning: no page errors', p.errors, []);
      await p.context().close();
    },
    async guideForIphone() { // docs/PLAYTEST.md, "Первый iPhone проверь заранее": on a healthy phone every point can be done as it is written
      const p = await open(PHONE);
      const named = async (name) => { await p.waitForTimeout(420); await p.locator('button:visible', { hasText: name }).first().tap({ timeout: 3000 }); };
      await named('Новая игра');
      await named('Сменить сейчас');
      await named('Открыть двери');
      await named('Следующий');
      await p.tap2('.choices button');
      await p.waitForSelector('.stack');
      await doubleTap(p, '.stack');
      await p.waitForSelector(T('accept'), { timeout: 8000 });
      eq('the guide, 1: two quick taps on the pile, and the machine has counted it once', digits(await p.textContent('.machine')).replace(/^0+/, '').length > 0 && (await p.visible(T('accept'))), true);
      await named('Принять');
      await p.waitForSelector(T('field'));
      await p.waitForTimeout(420);
      await p.tap('[data-key="1"]');
      const zero = await p.locator('[data-key="0"]').boundingBox();
      for (let i = 0; i < 5; i++) { await p.touchscreen.tap(zero.x + zero.width / 2, zero.y + zero.height - 1.5); await p.waitForTimeout(90); }
      eq('the guide, 2: one and five zeros', (await p.textContent(T('field'))).replace(/\s/g, ' ').trim(), '100 000');
      await named('✎');
      await p.locator(T('note-text')).fill('слово');
      await named('Сохранить');
      await named('✎');
      await named('Открыть отчёт о прохождении');
      eq('the guide, 3 and 6: the note is in the report, and the report can be copied', [/слово/.test(await p.inputValue(T('report-text'))), (await p.textContent(T('report-copy'))).trim()], [true, 'Скопировать текст']);
      eq('the guide: no page errors', p.errors, []);
      await p.context().close();
    },
    async noStorage() { // private mode of some browsers: storage throws
      const p = await open({}, () => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }); });
      await p.tap2(T('new'));
      await steps(p, (s) => s === 'shift');
      eq('without storage the player is told not to close the tab', /не закрывай вкладку/.test(await p.textContent('.toasts')), true);
      eq('without storage the day can still be played', await steps(p, (s) => s === 'results'), true);
      await p.waitForTimeout(300);
      await p.click(T('report'));
      eq('without storage the report still works', /День 1 — обслужено: 7/.test(await p.inputValue(T('report-text'))), true);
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
      await steps(p, async (s, sol) => s === 'shift' && sol.step === 'enter' && sol.op !== 'exchange' && (await p.bank('state')).day === 2);
      await p.waitForTimeout(300); // the screen has changed by itself: the first keys are taken for the old one
      const right = (await p.bank('solution')).arg;
      await p.keyboard.type(right.slice(0, 1));
      const full = await p.textContent(T('visor'));
      await p.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'м', code: 'KeyV', bubbles: true })));
      await p.waitForTimeout(80);
      eq('the visor shows a hint in place and keeps the typed digits', [await p.visible('.hint'), (await p.textContent(T('field'))).replace(/\D/g, ''), (await p.textContent('.ghost')).replace(/\D/g, '')], [true, right.slice(0, 1), right]);
      const charge = await p.textContent(T('visor'));
      eq('the visor key works on a Russian layout', charge !== full, true);
      await p.keyboard.press('v');
      await p.waitForTimeout(80);
      eq('the same hint is not charged twice', await p.textContent(T('visor')), charge);
      // a sum the system refuses stays in the field together with the hint
      await p.keyboard.press('Backspace');
      await p.keyboard.type('7');
      await p.keyboard.press('Enter');
      await p.waitForTimeout(80);
      eq('a refused sum stays on the screen', [(await p.bank('solution')).step, await p.textContent(T('field')), await p.visible('.hint')], ['enter', '7', true]);
      eq('visor: no page errors', p.errors, []);
      await p.context().close();
    },
    async noteKeepsText() {
      const p = await open({}, 2);
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'enter');
      await p.click(T('note'));
      await p.waitForTimeout(80);
      await p.keyboard.type('важно');
      await p.mouse.click(20, 740);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(50);
      eq('a tap beside the note and Escape keep the written text', [await p.visible('.modal'), await p.inputValue(T('note-text'))], [true, 'важно']);
      const box = await p.locator(T('note-text')).boundingBox();
      await p.mouse.move(box.x + 60, box.y + 12);
      await p.mouse.down();
      await p.mouse.move(20, 740, { steps: 4 });
      await p.mouse.up();
      eq('selecting text past the edge does not close the note', await p.visible(T('note-text')), true);
      eq('the game behind a dialog is out of reach', await p.evaluate(() => document.getElementById('app').hasAttribute('inert')), true);
      await p.tap2(T('note-report'));
      await p.waitForTimeout(80);
      eq('the report opened from the note already has it', /ввод суммы\/счёта: важно/.test(await p.inputValue(T('report-text'))), true);
      await p.tap2(T('report-close'));
      await p.tap2(T('note'));
      await p.waitForTimeout(80);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(50);
      eq('an empty note closes by Escape, and the game is back', [await p.visible('.modal'), await p.evaluate(() => document.getElementById('app').hasAttribute('inert'))], [false, false]);
      await p.focus(T('note'));
      await p.keyboard.press('Tab');
      await p.keyboard.press('Shift+Tab'); // the player walks with Tab
      await p.keyboard.press('Enter');
      eq('opened by Enter, the note is ready for writing and empty', [await p.evaluate(() => document.activeElement.className), await p.inputValue(T('note-text'))], ['note-text', '']);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(50);
      await p.keyboard.type('4');
      eq('and hears the keys again', digits(await p.textContent(T('field'))), '4');
      eq('note: no page errors', p.errors, []);
      await p.context().close();
    },
    async focusAndKeys() {
      const p = await open({}, 2);
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'enter');
      await p.waitForTimeout(300);
      await p.click('[data-key="5"]');
      await p.keyboard.press(' ');
      await p.waitForTimeout(50);
      eq('Space after a click on a key types nothing', digits(await p.textContent(T('field'))), '5');
      await p.keyboard.press('Backspace');
      for (let i = 0; i < 4; i++) await p.keyboard.press('Tab');
      const right = (await p.bank('solution')).arg;
      await p.keyboard.type(right);
      eq('digits typed after Tab', digits(await p.textContent(T('field'))), right);
      await p.keyboard.press('Enter');
      await p.waitForTimeout(80);
      eq('Enter after them accepts the sum, whatever button has the focus', (await p.bank('solution')).step !== 'enter', true);
      eq('focus: no page errors', p.errors, []);
      await p.context().close();
    },
    async doubleEnter() {
      const p = await open({}, 3);
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.op === 'utility' && sol.step === 'enter');
      await p.waitForTimeout(300);
      const right = (await p.bank('solution')).arg;
      await p.keyboard.type(right.slice(0, -1) + ((Number(right.slice(-1)) + 1) % 10));
      await p.keyboard.press('Enter');
      await p.waitForTimeout(40);
      await p.keyboard.press('Enter');
      await p.waitForTimeout(80);
      const sol = await p.bank('solution');
      eq('a double Enter on a mistyped account stops at the address', [sol.step, sol.arg !== null, await p.visible('.check-row')], ['check', true, true]);
      await p.keyboard.press('2');
      await p.keyboard.press('Enter');
      await p.waitForTimeout(80);
      eq('a flagged address leads back to the account', (await p.bank('solution')).step, 'enter');
      eq('double Enter: no page errors', p.errors, []);
      await p.context().close();
    },
    async twoThumbs() {
      const p = await open(PHONE, 2);
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'enter');
      await p.waitForTimeout(300);
      const send = await fingers(p);
      const at = async (sel, id) => ({ ...(await middle(p, sel)), id });
      const typed = async () => digits(await p.textContent(T('field')));
      const [one, two, three] = [await at('[data-key="1"]', 1), await at('[data-key="2"]', 2), await at('[data-key="3"]', 3)];
      await send('touchStart', one);
      await send('touchStart', one, two);
      await send('touchEnd', one);
      await send('touchStart', two, three);
      await send('touchEnd', two);
      await send('touchEnd', three);
      await p.waitForTimeout(100);
      eq('digits typed with two thumbs that overlap are all there', await typed(), '123');
      await p.tap(`[data-key="4"]`);
      await p.waitForTimeout(400); // a late click must not count the same touch again
      eq('and one tap is one digit', await typed(), '1234');
      for (let i = 0; i < 4; i++) await p.tap('[data-key="⌫"]');
      await send('touchStart', one);
      await send('touchStart', one, two);
      await send('touchEnd', two); // the second thumb lifts first
      await send('touchEnd', one);
      await p.waitForTimeout(100);
      eq('digits come in the order in which the thumbs came down', await typed(), '12');
      const box = await p.locator('[data-key="5"]').boundingBox();
      const edge = { x: box.x + box.width / 2, y: box.y + box.height - 3, id: 1 };
      await p.tap('[data-key="5"]');
      await send('touchStart', edge);
      await send('touchMove', { ...edge, y: edge.y + 6 });
      await send('touchEnd');
      await p.waitForTimeout(100);
      eq('a repeated digit counts when the finger lifts a little below the key', await typed(), '1255');
      for (let i = 0; i < 4; i++) await p.tap('[data-key="⌫"]');
      const right = (await p.bank('solution')).arg;
      for (const c of right.slice(0, -1)) await p.tap(`[data-key="${c}"]`);
      const [last, ok] = [await at(`[data-key="${right.at(-1)}"]`, 1), await at(T('enter-ok'), 2)];
      await send('touchStart', last);
      await send('touchStart', last, ok);
      await send('touchEnd', ok);
      await send('touchEnd', last);
      await p.waitForTimeout(200);
      eq('"Готово" pressed over the last digit takes the whole number', [(await p.bank('solution')).step !== 'enter', await p.visible('.toast.bad')], [true, false]);
      eq('two thumbs: no page errors', p.errors, []);
      await p.context().close();
    },
    async betweenKeys() { // an iPhone takes a finger between two keys for a tap on one of them, and a second finger for a tap half-way
      const p = await open(PHONE);
      await p.tap2(T('new'));
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'enter' && sol.arg === '950000');
      await p.waitForTimeout(300);
      const typed = async () => digits(await p.textContent(T('field')));
      for (const [key, under] of [['9', -10], ['5', -10], ['0', -10], ['0', 3], ['0', -10], ['0', 3]]) await iphoneTap(p, `[data-key="${key}"]`, under);
      eq('a zero pressed at the very edge of its key is not lost', await typed(), '950000');
      for (let i = 0; i < 6; i++) await iphoneTap(p, '[data-key="⌫"]', i % 2 ? 3 : -10);
      eq('and neither is "erase"', await typed(), '');
      await p.evaluate(() => { // thumbs on 1 and 3 at once: the phone clicks between them, on 2
        const at = (k) => { const r = document.querySelector(`[data-key="${k}"]`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
        const send = (k, type, id) => document.querySelector(`[data-key="${k}"]`).dispatchEvent(new (type === 'click' ? MouseEvent : PointerEvent)(type, { bubbles: true, cancelable: true, clientX: at(k).x, clientY: at(k).y, detail: type === 'click' ? 1 : 0, pointerId: id, pointerType: 'touch', isPrimary: id === 1 }));
        for (const [k, type, id] of [['1', 'pointerdown', 1], ['3', 'pointerdown', 2], ['1', 'pointerup', 1], ['3', 'pointerup', 2], ['2', 'click', 0]]) send(k, type, id);
      });
      eq('two thumbs type two digits, not three', await typed(), '13');
      eq('between keys: no page errors', p.errors, []);
      await p.context().close();
    },
    async edgeOfKeys() { // Chrome gives a key the finger that came down just above it, but may send its click between the keys
      const p = await open(PHONE, 2);
      await p.tap2(T('continue'));
      const send = await fingers(p);
      const touch = async (x, y) => { await send('touchStart', { x, y, id: 1, radiusX: 11, radiusY: 11 }); await send('touchEnd'); };
      const box = (sel) => p.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, bottom: r.bottom }; }, sel);
      const press = (sel) => p.evaluate((s) => document.querySelector(s).click(), sel);
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'enter');
      await p.waitForTimeout(300);
      const lost = [];
      for (const [upper, lower] of [['2', '5'], ['5', '8'], ['8', '0']]) {
        const [a, b] = [await box(`[data-key="${upper}"]`), await box(`[data-key="${lower}"]`)];
        await press('[data-key="1"]'); // a sum does not begin with a zero
        for (let y = a.bottom - 1; y < b.top + 1; y += 0.5) {
          await touch(a.x, y);
          const typed = digits(await p.textContent(T('field')));
          if (typed === `1${upper}` || typed === `1${lower}`) await press('[data-key="⌫"]');
          else lost.push(`${upper}/${lower} at ${y.toFixed(1)}: ${typed}`);
        }
        await press('[data-key="⌫"]');
      }
      eq('every tap between two rows of keys types one digit', lost, []);
      const mute = []; // the other thumb is still on "1": the browser makes no click at all
      for (const [upper, lower] of [['2', '5'], ['5', '8'], ['8', '0']]) {
        const [one, a, b] = [await middle(p, '[data-key="1"]'), await box(`[data-key="${upper}"]`), await box(`[data-key="${lower}"]`)];
        for (let y = a.bottom + 0.5; y < b.top; y += 1) {
          await send('touchStart', { ...one, id: 1 });
          await send('touchStart', { ...one, id: 1 }, { x: a.x, y, id: 2, radiusX: 11, radiusY: 11 });
          await send('touchEnd', { ...one, id: 1 });
          await send('touchEnd');
          const typed = digits(await p.textContent(T('field')));
          if (typed !== `1${upper}` && typed !== `1${lower}`) mute.push(`${upper}/${lower} at ${y.toFixed(1)}: ${typed}`);
          while (digits(await p.textContent(T('field')))) await press('[data-key="⌫"]');
        }
      }
      eq('and so does a second finger there', mute, []);
      for (const k of '12345') await press(`[data-key="${k}"]`);
      const del = await middle(p, '[data-key="⌫"]');
      await send('touchStart', { ...del, id: 1 });
      await send('touchStart', { ...del, id: 1 }, { x: del.x + 14, y: del.y, id: 2 });
      await send('touchEnd', { ...del, id: 1 });
      await send('touchEnd');
      await p.waitForTimeout(800);
      eq('two fingers on ⌫ erase two digits and nothing more later', digits(await p.textContent(T('field'))), '123');
      while (digits(await p.textContent(T('field')))) await press('[data-key="⌫"]');
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'payout');
      await p.waitForTimeout(300);
      const deaf = [];
      for (const [width, height] of [[390, 664], [412, 760]]) {
        await p.setViewportSize({ width, height });
        await p.waitForTimeout(150);
        const b = await box(T('by-1'));
        for (let y = b.top - 2; y < b.top + 1; y += 0.5) {
          await press(T('by-10'));
          await touch(b.x, y);
          if (!(await p.evaluate((s) => document.querySelector(s).classList.contains('on'), T('by-1')))) deaf.push(`${width}x${height} at ${y.toFixed(1)}`);
        }
      }
      eq('and every tap at the edge of "по 1" switches', deaf, []);
      eq('edges of keys: no page errors', p.errors, []);
      await p.context().close();
    },
    async otherHands() { // a screen reader, and a laptop with a touch screen: a finger rests on one key while the mouse presses another
      const p = await open({ viewport: { width: 1280, height: 720 }, hasTouch: true }, 2);
      await p.click(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'enter');
      await p.waitForTimeout(300);
      const typed = async () => digits(await p.textContent(T('field')));
      await p.evaluate(() => document.querySelector('[data-key="6"]').dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerType: '' })));
      eq('the click of a screen reader types', await typed(), '6');
      await p.evaluate(() => document.querySelector('[data-key="⌫"]').click());
      const send = await fingers(p);
      const [five, two] = [await middle(p, '[data-key="5"]'), await middle(p, '[data-key="2"]')];
      await send('touchStart', { ...five, id: 1 });
      await p.mouse.click(two.x, two.y);
      await send('touchEnd');
      await p.waitForTimeout(100);
      eq('a finger and the mouse type a digit each', await typed(), '52');
      eq('other hands: no page errors', p.errors, []);
      await p.context().close();
    },
    async thumbOnTheTray() { // "по 10" and "Очистить" work while the other thumb is still on a note
      const p = await open(PHONE, 2);
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'payout');
      await p.waitForTimeout(300);
      const send = await fingers(p);
      const at = async (sel, id) => ({ ...(await middle(p, sel)), id });
      const total = async () => digits((await p.textContent('.tray-total')).split('/')[0]);
      const over = async (one, two) => { await send('touchStart', one); await send('touchStart', one, two); await send('touchEnd', one); await send('touchEnd', two); await p.waitForTimeout(60); };
      await over(await at('[data-denom="1000"]', 1), await at(T('by-10'), 2));
      await p.tap('[data-denom="1000"]');
      eq('"по 10" counts under the second thumb', await total(), '11000');
      await over(await at('[data-denom="1000"]', 1), await at(T('tray-clear'), 2));
      eq('and so does "Очистить"', await total(), '0');
      eq('thumb on the tray: no page errors', p.errors, []);
      await p.context().close();
    },
    async lowScreens() { // an SE under Safari's tall bars and the first SE: the numbers of the step and its button are in sight
      for (const [width, height] of [[375, 495], [320, 454]]) {
        const p = await open({ ...PHONE, viewport: { width, height } }, 2);
        const size = `${width}x${height}`;
        eq(`${size}: the first button is in sight`, await inSight(p, T('continue')), true);
        await p.tap2(T('continue'));
        const seen = {};
        await steps(p, async (s, sol) => {
          if (s !== 'shift') return s === 'reconcile';
          if (seen[sol.step] === false || !['enter', 'payout', 'check', 'choose'].includes(sol.step)) return false;
          await p.waitForTimeout(30);
          const must = { enter: ['.source', '.field-wrap', T('enter-ok')], payout: ['.tray-total', T('give')], check: [T('check-ok')], choose: ['.quote'] }[sol.step];
          const told = sol.step === 'enter' && !(await p.visible('.source')) ? ['.bubble-text', ...must.slice(1)] : must;
          const hidden = [];
          for (const q of told) if (q !== '.bubble-text' && (await inSight(p, q)) !== true) hidden.push(q);
          seen[sol.step] = hidden.length ? hidden.join() : seen[sol.step] ?? true;
          return false;
        });
        eq(`${size}: sums, totals and buttons are in sight on every step of the day`, seen, { ...seen, ...Object.fromEntries(Object.keys(seen).map((k) => [k, true])) });
        eq(`${size}: every kind of step was seen`, Object.keys(seen).sort(), ['check', 'choose', 'enter', 'payout']);
        await p.click(T('note'));
        await p.waitForTimeout(80);
        eq(`${size}: the note has room for two lines`, await p.evaluate(() => document.querySelector('.note-text').clientHeight >= 60), true);
        eq(`${size}: no page errors`, p.errors, []);
        await p.context().close();
      }
    },
    async turnedPhone() { // the phone is turned, or Safari's bars come back: the main button does not slide under the edge
      const p = await open({ ...PHONE, viewport: { width: 375, height: 667 } }, 1);
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'check');
      await p.waitForTimeout(300);
      for (const [width, height] of [[375, 548], [375, 667], [667, 331], [375, 548], [568, 268], [375, 667]]) {
        await p.setViewportSize({ width, height });
        await p.waitForTimeout(120);
        eq(`${width}x${height} in the middle of a step: its button is in sight`, await inSight(p, T('check-ok')), true);
      }
      eq('turned phone: no page errors', p.errors, []);
      await p.context().close();
    },
    async hintStays() { // the paid hint or the memo is being read when the phone is turned or Safari's bars come back
      const p = await open({ ...PHONE, viewport: { width: 375, height: 548 } }, [2, 4244]);
      const turn = async (sel) => {
        const seen = [await inSight(p, sel)];
        for (const [width, height] of [[375, 488], [375, 548], [667, 331], [375, 548]]) {
          await p.setViewportSize({ width, height });
          await p.waitForTimeout(120);
          if (width === 375) seen.push(await inSight(p, sel));
        }
        return seen;
      };
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.op === 'exchange' && sol.step === 'payout');
      await p.waitForTimeout(300);
      await p.tap2(T('visor'));
      eq('the hint stays in sight', await turn('.hint'), [true, true, true, true]);
      await steps(p, (s, sol) => s === 'shift' && sol.op === 'withdraw' && sol.step === 'check');
      await p.waitForTimeout(300);
      if (await p.visible(T('help'))) await p.tap2(T('help'));
      eq('and so does the memo', await turn(T('rule')), [true, true, true, true]);
      eq('hint: no page errors', p.errors, []);
      await p.context().close();
    },
    async hintAfterTurning() { // the same, opened while the phone lies on its side
      for (const [side, upright, step] of [[[640, 320], [360, 560], 'payout'], [[812, 311], [375, 629], 'enter']]) {
        const p = await open({ ...PHONE, viewport: { width: side[0], height: side[1] } }, [2, 4244]);
        await p.tap2(T('continue'));
        await steps(p, (s, sol) => s === 'shift' && sol.op === 'exchange' && sol.step === step);
        await p.waitForTimeout(300);
        await p.tap2(T('visor'));
        await p.waitForTimeout(120);
        await p.setViewportSize({ width: upright[0], height: upright[1] });
        await p.waitForTimeout(250);
        eq(`${step}: the hint is still in sight when the phone stands up`, await inSight(p, '.hint'), true);
        eq('turning: no page errors', p.errors, []);
        await p.context().close();
      }
    },
    async roomForTheHint() { // the hint is paid for: it is seen in full, and the main button does not slide away because of it
      const whole = (page, sel) => page.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }, sel);
      for (const [width, height] of [[740, 300], [667, 311]]) { // on its side: the memo is open on the left
        const p = await open({ ...PHONE, viewport: { width, height } }, [4, 4246]);
        await p.tap2(T('continue'));
        await steps(p, (s, sol) => s === 'shift' && sol.op === 'withdraw' && sol.step === 'check');
        await p.waitForTimeout(300);
        const memo = await p.visible(T('rule'));
        await doubleTap(p, T('visor'));
        await p.waitForTimeout(450);
        eq(`${width}x${height}: the memo makes room for the hint, also after a double tap`, [memo, await p.visible(T('rule')), await p.visible(T('help')), await inSight(p, '.hint')], [true, false, true, true]);
        eq('and the main button is whole', await whole(p, T('check-ok')), true);
        await steps(p, (s, sol) => s === 'shift' && sol.step === 'payout');
        await p.waitForTimeout(450);
        if (!(await p.visible(T('rule')))) await p.tap2(T('help'));
        const send = await fingers(p);
        for (let i = 0; i < 3; i++) { // the memo opened by hand may be longer than the screen: a swipe over the work brings the button back
          await send('touchStart', { x: width * 0.7, y: height - 70 });
          for (let y = height - 100; y > 60; y -= 30) { await send('touchMove', { x: width * 0.7, y }); await p.waitForTimeout(16); }
          await send('touchEnd');
          await p.waitForTimeout(350);
        }
        eq('with an open memo "Отдать клиенту" can be reached', await whole(p, T('give')), true);
        eq('room for the hint: no page errors', p.errors, []);
        await p.context().close();
      }
      for (const [width, height] of [[360, 560], [320, 454]]) { // upright: the client's words stay at the top, over whatever scrolls
        const p = await open({ ...PHONE, viewport: { width, height } }, [3, 4245]);
        await p.tap2(T('continue'));
        await steps(p, (s, sol) => s === 'shift' && sol.op === 'withdraw' && sol.step === 'enter');
        await p.waitForTimeout(450);
        await p.tap2(T('visor'));
        await p.waitForTimeout(150);
        eq(`${width}x${height}: the hint is not behind the client's words`, await inSight(p, '.hint'), true);
        eq('words over the hint: no page errors', p.errors, []);
        await p.context().close();
      }
    },
    async paleNumber() { // the number that the visor shows lies exactly under the digits being typed
      for (const [width, height] of [[844, 326], [390, 664]]) {
        const p = await open({ ...PHONE, viewport: { width, height } }, 3);
        await p.tap2(T('continue'));
        await steps(p, (s, sol) => s === 'shift' && sol.step === 'enter');
        await p.waitForTimeout(300);
        await p.tap2(T('visor'));
        const look = () => p.evaluate(() => ['.ghost', '.field'].map((q) => {
          const el = document.querySelector(q);
          const words = document.createRange();
          words.selectNodeContents(el);
          return [el.textContent.replace(/\D/g, ''), getComputedStyle(el).fontSize, Math.round(words.getBoundingClientRect().left)];
        }));
        const right = (await look())[0][0];
        for (const k of right.slice(0, 3)) await p.tap2(`[data-key="${k}"]`);
        const [pale, typed] = await look();
        eq(`${width}x${height}: the pale number of the visor lies under the typed digits`, [pale.slice(1), typed[0].length > 0 && pale[0].startsWith(typed[0])], [typed.slice(1), true]);
        eq('pale number: no page errors', p.errors, []);
        await p.context().close();
      }
    },
    async resultFromItsTop() { // the last step stood at its end: the card with the stars is read from the beginning
      const p = await open({ ...PHONE, viewport: { width: 320, height: 454 } }, 2);
      await p.tap2(T('continue'));
      const opened = [];
      await steps(p, async (s, sol) => {
        if (s === 'reconcile') return true;
        if (s === 'shift' && sol.step === 'payout') { // everything but one note
          let left = Number(sol.arg);
          const plan = [];
          for (const d of [200000, 100000, 50000, 20000, 10000, 5000, 2000, 1000]) while (left >= d) { plan.push(d); left -= d; }
          await p.waitForTimeout(300);
          for (const d of plan.slice(1)) await p.evaluate((x) => { document.querySelector(`[data-denom="${x}"]`).click(); }, d);
          await p.evaluate(() => { const m = document.querySelector('.panel'); m.scrollTop = m.scrollHeight; });
          await p.waitForTimeout(80);
          await p.tap(T('give'));
          await p.waitForTimeout(250);
          if (await p.visible(T('result-ok'))) opened.push(await p.evaluate(() => { const m = document.querySelector('.panel'); return [m.scrollTop, m.scrollHeight > m.clientHeight]; }));
        }
        return opened.length > 1;
      });
      eq('a long card with the result opens from its top', opened, [[0, true], [0, true]]);
      eq('result: no page errors', p.errors, []);
      await p.context().close();
    },
    async sideWithCamera() { // an iPhone on its side, its camera takes 50px of both sides: nothing lies over the work
      const p = await open({ ...PHONE, viewport: { width: 812, height: 311 } }, 5);
      const cdp = await p.context().newCDPSession(p);
      const insets = Object.fromEntries(Object.entries({ top: 0, left: 50, bottom: 21, right: 50 }).flatMap(([k, v]) => [[k, v], [`${k}Max`, v]]));
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
      await p.click(T('continue'));
      const over = new Set();
      let looks = 0;
      await steps(p, async (s, sol) => {
        if (s === 'reconcile') return true;
        if (s !== 'shift' || sol.step === 'shift') return false;
        const o = await p.evaluate(() => {
          const work = document.querySelector('.panel > .widget')?.getBoundingClientRect();
          if (!work) return null;
          return [...document.querySelectorAll('.panel > .client, .panel > .client *, .panel > .rule')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > work.left).map((e) => e.className || e.tagName);
        });
        if (o) looks++;
        for (const x of o ?? []) over.add(`${sol.op} ${sol.step}: ${x}`);
        return false;
      });
      eq('on its side nothing of the client lies over the work', [[...over], looks > 30], [[], true]);
      eq('on its side: no page errors', p.errors, []);
      await p.context().close();
    },
    async oldPhones() { // no dvh (iOS 14, Chrome 87): the page ends above the browser's bar; and a phone that is too old is told so
      const p = await open(PHONE, () => { const { supports } = CSS; CSS.supports = (...a) => !/dvh/.test(a.join()) && supports.apply(CSS, a); });
      const height = () => p.evaluate(() => Math.round(document.getElementById('app').getBoundingClientRect().height - innerHeight));
      const unit = () => p.evaluate(() => document.documentElement.style.getPropertyValue('--vh'));
      eq('without dvh the page is as high as the window', [await unit(), await height()], ['6.64px', 0]);
      await p.setViewportSize({ width: 390, height: 548 });
      await p.waitForTimeout(80);
      eq('and follows it', [await unit(), await height()], ['5.48px', 0]);
      // Safari with its bars folded: the page's own box is lower than the window
      await p.evaluate(() => (document.documentElement.style.height = '300px'));
      const page = await p.evaluate(() => { scrollTo(0, 50); return [getComputedStyle(document.documentElement).overflowY, scrollY]; });
      eq('a finger cannot pull the page and reload the game, and nothing is cut off below', [...page, await inSight(p, T('new'))], ['hidden', 0, true]);
      eq('no dvh: no page errors', p.errors, []);
      await p.context().close();
      const old = await open(PHONE, () => { delete Element.prototype.replaceChildren; });
      eq('a browser that cannot run the game says what to do', /iOS 15 и новее/.test(await old.textContent('body')), true);
      await old.context().close();
    },
    async quickKeys() { // a quick cashier: no key and no click made for the new screen is lost
      const p = await open({}, [2, 3]);
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'choose');
      await p.waitForTimeout(350);
      const usd = (await p.textContent('.quote')).match(/\d+/)[0];
      await p.keyboard.press('1');
      await p.waitForSelector(T('field'));
      await p.keyboard.type(usd, { delay: 60 });
      eq(`"1" for the rate and then ${usd} at once: every digit is there`, [usd[0], digits(await p.textContent(T('field')))], ['1', usd]);
      await steps(p, (s, sol) => s === 'shift' && sol.op === 'withdraw' && sol.step === 'enter');
      await p.waitForTimeout(350);
      await p.keyboard.type((await p.bank('solution')).arg);
      await p.keyboard.press('Enter');
      await p.waitForSelector('.tray');
      const note = await middle(p, '[data-denom="100000"]');
      await p.mouse.click(note.x, note.y);
      eq('a click right after Enter puts the note on the tray', digits((await p.textContent('.tray-total')).split('/')[0]), '100000');
      eq('quick keys: no page errors', p.errors, []);
      await p.context().close();
    },
    async morningDoubleTap() { // the morning is redrawn in place, with other buttons under the finger
      const chosen = (p) => p.evaluate(() => document.querySelector('.btn.preset.on')?.dataset.test);
      for (const answer of ['pw-change', 'pw-later']) {
        const p = await open(PHONE);
        await p.tap2(T('new'));
        await p.waitForTimeout(100);
        await doubleTap(p, T(answer));
        eq(`a double tap on ${answer} chooses no notes and opens no doors`, [await p.bank('screen'), await chosen(p)], ['morning', 'preset-normal']);
        await p.context().close();
      }
      const p = await open(PHONE, 4);
      await p.tap2(T('continue'));
      eq('day 4: first the torn pack, then the drawer and the doors', [await p.visible(T('torn-count')), await p.visible(T('preset-normal')), await p.visible(T('open'))], [true, false, false]);
      await p.tap2(T('torn-trust'));
      eq('"Поверить ленте": the whole answer is in sight', await p.evaluate(() => { const r = document.querySelector('.panel p.bad').getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; }), true);
      await p.waitForSelector(T('torn-act'));
      await doubleTap(p, T('torn-act'));
      eq('a double tap on the act opens no doors', [await p.bank('screen'), await chosen(p)], ['morning', 'preset-normal']);
      eq('morning: no page errors', p.errors, []);
      await p.context().close();
    },
    async dialogDoubleTap() { // what is under the finger after a dialog has come or gone must not be pressed
      for (const [width, height] of [[390, 844], [390, 664], [844, 390]]) {
        const p = await open({ ...PHONE, viewport: { width, height } }, 3);
        const at = `${width}x${height}`;
        const dialog = () => p.evaluate(() => { const m = document.querySelector('.modal'); return !m ? 'closed' : m.querySelector('.danger') ? 'asks to erase everything' : 'open'; });
        await p.tap2(T('continue'));
        await steps(p, (s) => s === 'results');
        await doubleTap(p, T('report'));
        eq(`${at}: a double tap opens the report and touches nothing in it`, await dialog(), 'open');
        await doubleTap(p, T('report-close'));
        eq(`${at}: a double tap closes it and touches nothing behind it`, [await dialog(), await p.bank('screen')], ['closed', 'results']);
        await steps(p, (s) => s === 'build');
        await doubleTap(p, T('note'));
        eq(`${at}: a double tap on the pencil leaves the note open`, await dialog(), 'open');
        await p.fill(T('note-text'), 'важно');
        await doubleTap(p, T('note-save'));
        eq(`${at}: a double tap saves it once and does not end the day`, [await dialog(), await p.bank('screen'), await p.evaluate(() => JSON.parse(localStorage.getItem('bank-teller-playlog-v1')).notes.length)], ['closed', 'build', 1]);
        eq(`${at} dialogs: no page errors`, p.errors, []);
        await p.context().close();
      }
    },
    async twoTabs() { // the tab that has fallen behind must not write its old day over the newer one
      const a = await open(PHONE, 2);
      const b = await a.context().newPage();
      await b.goto(URL);
      await b.waitForTimeout(350);
      const bank = (f) => b.evaluate((n) => window.__BANK__[n](), f);
      eq('the second tab offers the same day', (await b.textContent(T('continue'))).trim(), 'Продолжить · день 2');
      await a.tap2(T('continue'));
      await steps(a, (s) => s === 'shift');
      await b.waitForTimeout(450);
      await b.click(T('continue'));
      await b.waitForTimeout(100);
      eq('and goes on from the shift the first one has begun', await bank('screen'), 'shift');
      await steps(a, async () => (await bank('screen')) === 'title');
      eq('as soon as the first one has served a client, the second one is back at the title and says why', [await bank('screen'), /другой вкладке/.test(await b.textContent('.toasts'))], ['title', true]);
      await steps(a, async (s) => s === 'shift' && (await a.bank('state')).day === 3);
      await b.waitForTimeout(150);
      eq('and offers the day that is played now', (await b.textContent(T('continue'))).trim(), 'Продолжить · день 3');
      const log = () => a.evaluate(() => JSON.parse(localStorage.getItem('bank-teller-playlog-v1')).clients.length);
      const before = await log();
      await b.waitForTimeout(450);
      await b.click(T('report'));
      eq('its report has everything the first one has written', [before >= 7, await b.evaluate(() => document.querySelector('[data-test="report-text"]').value.includes('День 2 — обслужено: 7')), await log()], [true, true, before]);
      await b.waitForTimeout(450);
      await b.click(T('report-close'));
      // a note opened long ago in a tab that has fallen behind: the other tab has played on meanwhile
      await b.waitForTimeout(450);
      await b.click(T('continue'));
      await b.waitForTimeout(450);
      await b.click(T('note'));
      await b.fill(T('note-text'), 'важно');
      await steps(a, (s) => s === 'reconcile');
      const played = await log();
      await b.click(T('note-save'));
      eq('a note saved in the old tab adds to the report and erases nothing', [played > before, await log(), await a.evaluate(() => JSON.parse(localStorage.getItem('bank-teller-playlog-v1')).notes.length)], [true, played, 1]);
      eq('two tabs: no page errors', a.errors, []);
      await a.context().close();
    },
    async tabLeftBehind() { // the old tab comes back with a window still open, or after the game was erased for the next player
      const kept = (p) => p.evaluate(() => { const l = JSON.parse(localStorage.getItem('bank-teller-playlog-v1')); return l && [l.clients.length, l.days.length, l.notes.map((n) => n.text).join(), l.resumed ?? 0]; });
      const write = async (p, text) => { await p.tap2(T('note')); await p.fill(T('note-text'), text); await p.tap2(T('note-save')); await p.waitForTimeout(450); };
      const a = await open(PHONE);
      await a.tap2(T('new'));
      await steps(a, async (s) => s === 'shift' && (await served(a)) === 2);
      const b = await tab(a.context());
      await write(b, 'с первого экрана');
      await write(a, 'у окна');
      eq('a note written on the first screen of another tab stays, and nobody leaves the window', [await kept(a), await a.bank('screen')], [[2, 0, 'с первого экрана,у окна', 0], 'shift']);
      await a.tap2(T('note'));
      await b.tap2(T('continue'));
      await write(b, 'вторая');
      await a.fill(T('note-text'), 'первая');
      await a.tap2(T('note-save'));
      const notes = 'с первого экрана,у окна,вторая,первая';
      eq('a note of the old tab stands beside the note of the new one', await kept(a), [2, 0, notes, 1]);
      await a.waitForTimeout(500);
      eq('and the old tab goes back to the title', [await a.bank('screen'), /в другой вкладке/.test(await a.textContent('.toasts'))], ['title', true]);
      await a.tap2(T('continue'));
      await a.tap2(T('note'));
      await steps(b, (s) => s === 'title');
      await b.tap2(T('continue'));
      await steps(b, (s) => s === 'morning');
      const [clients, days] = await kept(b);
      await a.tap2(T('note-report'));
      eq('the report opened from the old window has the whole day and erases nothing', [clients, days, await kept(a), /обслужено: 7/.test(await a.inputValue(T('report-text')))], [7, 1, [7, 1, notes, 3], true]);
      await a.tap2(T('report-close'));
      await a.waitForTimeout(450);
      await a.tap2(T('continue'));
      await steps(a, (s) => s === 'shift');
      await b.waitForTimeout(450);
      await b.tap2(T('report'));
      await b.tap2(T('report-clear'));
      await b.waitForTimeout(800);
      await b.click(T('report-clear'));
      await a.waitForTimeout(500);
      eq('the game was erased for the next player: the old tab stops and has nothing to write back', [await a.bank('screen'), /стёрли в другой вкладке/.test(await a.textContent('.toasts')), await a.visible(T('continue')), await a.visible(T('report')), await kept(a)], ['title', true, false, false, null]);
      await a.tap2(T('new'));
      await steps(a, (s, sol) => s === 'shift' && sol.step === 'enter');
      await a.waitForTimeout(3000); // the observer talks at the window of the first client…
      await b.tap2(T('new')); // …and begins anew for the player
      await b.waitForTimeout(800);
      await b.click(T('new'));
      await a.waitForTimeout(500);
      await a.tap2(T('continue'));
      await steps(a, async (s) => s === 'shift' && (await served(a)) === 1);
      eq('and his seconds are not in the report of the next player', await a.evaluate(() => JSON.parse(localStorage.getItem('bank-teller-playlog-v1')).clients.map((c) => c.sec < 3)), [true]);
      eq('a tab left behind: no page errors', [...a.errors, ...b.errors], []);
      await a.context().close();
    },
    async eveningSearch() { // a day with two mistakes: double taps in the journal, a closed tab in the middle of the search
      const p = await open(PHONE, [2, 3]);
      await p.tap2(T('continue'));
      const wrong = []; // tickets of the two spoiled clients
      await steps(p, async (s, sol) => {
        if (s === 'shift' && sol.step === 'choose' && !wrong.length) { // the rate for selling dollars
          wrong.push(sol.ticket);
          await p.tap2(T('opt-1'));
          await p.waitForTimeout(60);
        } else if (s === 'shift' && sol.step === 'enter' && sol.op === 'deposit' && wrong.length === 1) { // one zero too many
          wrong.push(sol.ticket);
          await p.waitForTimeout(260);
          await p.keyboard.type(`${sol.arg}0`);
          await p.keyboard.press('Enter');
          await p.waitForTimeout(60);
        }
        return s === 'reconcile';
      });
      eq('two clients are served wrongly', wrong.length, 2);
      const search = async () => { if (await p.visible(T('recount'))) await p.tap2(T('recount')); await p.waitForSelector(T('not-found')); }; // the last step of the day may have pressed it already
      const open1 = () => p.evaluate(() => [...document.querySelectorAll('.jline')].flatMap((l, i) => (l.classList.contains('open') ? [i] : [])));
      const rest = async () => Number(digits(await p.textContent(T('rest'))));
      await search();
      const n = await p.locator('.jline').count();
      const got = [];
      for (let i = 0; i < n; i++) { await doubleTap(p, `.jline >> nth=${i}`); got.push(await open1()); }
      eq('a double tap on a line opens this line and leaves it open', got, Array.from({ length: n }, (_, i) => [i]));
      const all = await rest();
      await p.tap2(T('visor-lines'));
      await p.waitForTimeout(80);
      const marked = (await p.$$eval('.jline.hl .tk', (ls) => ls.map((l) => l.textContent))).filter((t) => wrong.includes(t)).length;
      eq(`the glasses say how many of the three lines are wrong (${marked})`, (await p.textContent('.toasts')).includes(marked > 1 ? `Среди подсвеченных строк ошибок: ${marked}` : 'Ошибка — в одной из подсвеченных строк'), true);
      for (let i = 0; i < n && !(await p.visible(T('fix'))); i++) {
        await p.locator(`.jline >> nth=${i}`).evaluate((e) => e.scrollIntoView({ block: 'center' }));
        await p.tap2(`.jline >> nth=${i}`);
        await p.waitForTimeout(80);
      }
      await p.tap(T('fix')); // at once: a quick tap in another place is not the second half of a double one
      await p.waitForTimeout(100);
      const left = await rest();
      eq('one mistake is found, a part is left', left > 0 && left < all, true);
      await p.reload();
      await p.waitForTimeout(350);
      await p.tap2(T('continue'));
      await p.waitForSelector(T('recount'));
      await search();
      eq('after a reload it stays found', [await rest(), await p.locator('.jline.done').count()], [left, 1]);
      await p.tap2(T('not-found'));
      await p.waitForTimeout(760);
      await p.tap(T('not-found'));
      await p.waitForTimeout(100);
      eq('only the rest is lost', digits((await p.textContent('.card.results')).match(/Недостача([^З]*)/)[1]), String(left));
      await steps(p, (s) => s === 'morning');
      eq('and the morning does not call the fund unhurt', /фонд не пострадал/.test(await p.textContent('.panel')), false);
      eq('evening search: no page errors', p.errors, []);
      await p.context().close();
    },
    async fullStorage() { // the page can read but not write
      const p = await open(PHONE, 2);
      await p.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
      await p.tap2(T('continue'));
      await steps(p, () => p.visible(T('lunch-ok')));
      eq('when nothing can be saved, the lunch card says so', [/Игра сохранена/.test(await p.textContent('.card.lunch')), /не закрывай вкладку/.test(await p.textContent('.card.lunch'))], [false, true]);
      await steps(p, (s) => s === 'results');
      await p.tap2(T('report'));
      eq('and the report still has the whole day', /День 2 — обслужено: 7/.test(await p.inputValue(T('report-text'))), true);
      eq('full storage: no page errors', p.errors, []);
      await p.context().close();
    },
    async quickFirstTap() { // right after a new screen a double tap presses nothing, but a quick tap elsewhere counts
      for (const quick of [true, false]) {
        const p = await open(PHONE, 2);
        await p.tap2(T('continue'));
        await steps(p, (s, sol) => s === 'shift' && sol.op === 'withdraw' && sol.step === 'enter');
        await p.waitForTimeout(300);
        await p.keyboard.type((await p.bank('solution')).arg);
        await p.evaluate(() => { // when the tray appears and when the finger comes down
          new MutationObserver(() => { if (!window.__at && document.querySelector('.tray')) window.__at = performance.now(); }).observe(document.querySelector('.panel'), { childList: true, subtree: true });
          window.addEventListener('pointerdown', () => (window.__down = performance.now()), true);
        });
        const b = await p.locator(T('enter-ok')).boundingBox();
        const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
        await p.touchscreen.tap(x, y);
        await p.waitForSelector('.tray');
        const [far, under] = await p.evaluate(([px, py]) => {
          const notes = [...document.querySelectorAll('[data-denom]')].map((n) => { const r = n.getBoundingClientRect(); return { note: n.dataset.denom, x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
          return [notes.find((n) => Math.hypot(n.x - px, n.y - py) > 90), document.elementFromPoint(px + 6, py - 5)?.closest('[data-denom]')?.dataset.denom ?? 'nothing'];
        }, [x, y]);
        await (quick ? p.touchscreen.tap(far.x, far.y) : p.touchscreen.tap(x + 6, y - 5));
        const soon = await p.evaluate(() => window.__down - window.__at);
        await p.waitForTimeout(60);
        const got = digits((await p.textContent('.tray-total')).split('/')[0]);
        if (soon >= 250) console.log(`note ${quick ? 'a quick tap' : 'a double tap'}: too slow to prove anything (${Math.round(soon)} ms)`);
        else eq(quick ? 'a quick first tap on the new screen counts' : `a double tap on "Готово" puts no money on the tray (under the finger: ${under})`, got, quick ? far.note : '0');
        eq('quick taps: no page errors', p.errors, []);
        await p.context().close();
      }
    },
    async slowDoubleTap() { // 0.33 s after the first tap: nobody has read the question yet, and the finger is over a rate
      const p = await open(PHONE, 2);
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.op === 'exchange' && sol.step === 'countIn');
      await p.tap2(T('feed'));
      await p.waitForSelector(T('accept'));
      const b = await p.locator(T('accept')).boundingBox();
      await p.waitForTimeout(420);
      await p.evaluate(() => new MutationObserver(() => { if (!window.__at && document.querySelector('.cards')) window.__at = performance.now(); }).observe(document.querySelector('.panel'), { childList: true, subtree: true }));
      const card = async () => p.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.card-opt')?.dataset.test ?? 'nothing', [b.x + b.width * 0.75, b.y + b.height / 2]);
      await p.touchscreen.tap(b.x + b.width * 0.75, b.y + b.height / 2);
      await p.waitForSelector('.cards');
      const under = await card();
      const soon = await p.evaluate(async () => { await new Promise((r) => setTimeout(r, Math.max(0, 330 - (performance.now() - window.__at)))); return performance.now() - window.__at; });
      await p.touchscreen.tap(b.x + b.width * 0.75, b.y + b.height / 2);
      await p.waitForTimeout(60);
      if (soon > 390) console.log(`note a slow double tap: too slow to prove anything (${Math.round(soon)} ms)`);
      else eq(`a slow double tap chooses no rate (under the finger: ${under})`, (await p.bank('solution')).step, 'choose');
      eq('slow double tap: no page errors', p.errors, []);
      await p.context().close();
    },
    async rateBack() { // the wrong rate can be taken back from both next screens, and the glasses say so
      const p = await open(PHONE, 2);
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.op === 'exchange' && sol.step === 'choose');
      const step = async () => (await p.bank('solution')).step;
      await p.tap2(T('opt-1'));
      await p.tap2(T('visor'));
      eq('the glasses warn about a wrong rate and give no sum', [/Курс не тот/.test(await p.textContent('.hint')), await p.textContent('.ghost')], [true, '']);
      await p.tap2(T('rechoose'));
      eq('back from the sum to the rate', await step(), 'choose');
      await p.tap2(T('opt-1'));
      await p.waitForTimeout(420);
      await p.keyboard.type((await p.bank('solution')).arg);
      await p.tap2(T('enter-ok'));
      eq('the tray offers the way back too', [await step(), await p.visible(T('rechoose'))], ['payout', true]);
      await p.screenshot({ path: path.join(out, 'rate-back.png') });
      await p.tap2(T('rechoose'));
      await p.tap2(T('opt-0'));
      await steps(p, (s) => s === 'reconcile');
      eq('and the drawer matches in the evening', await p.bank('diff'), 0);
      eq('rate: no page errors', p.errors, []);
      await p.context().close();
    },
    async reloadInTheEvening() { // the phone rings during the recount: its time and hints stay in the report, and nobody is sent back to the hall
      const p = await open(PHONE, [2, 3]);
      const kept = () => p.evaluate(() => JSON.parse(localStorage.getItem('bank-teller-playlog-v1')).recon ?? null);
      const report = async () => {
        await p.tap2(T('report'));
        await p.waitForSelector(T('report-text'));
        const line = (await p.inputValue(T('report-text'))).match(/День 2 —.*/)?.[0] ?? '';
        await p.keyboard.press('Escape');
        return line;
      };
      await p.tap2(T('continue'));
      let wrong = false;
      await steps(p, async (s, sol) => { // one wrong rate: there is something to look for
        if (s === 'shift' && sol.step === 'choose' && !wrong) {
          wrong = true;
          await p.evaluate(() => document.querySelector('[data-test="opt-1"]').click());
        }
        return s === 'reconcile';
      });
      await p.bank('timeScale', 1);
      await p.tap2(T('recount'));
      await p.waitForSelector(T('visor-lines'));
      await p.waitForTimeout(2500);
      await p.tap2(T('visor-lines'));
      await p.waitForTimeout(100);
      const before = await kept();
      eq('the recount is measured while it goes on', [before.day, before.sec > 3, before.hints], [2, true, 1]);
      await p.reload();
      await p.waitForSelector(T('continue'));
      await p.waitForTimeout(400);
      eq('whoever stops in the middle of it leaves a trace in the report', /сверка не закончена, прошло \d+ с, подсказок визора: 1$/.test(await report()), true);
      await p.waitForTimeout(400);
      await p.tap2(T('continue'));
      await p.waitForTimeout(250);
      eq('after a reload the recount is back at once', [await p.bank('screen'), (await p.textContent('.toasts')).trim()], ['reconcile', '']);
      await p.waitForTimeout(400);
      await p.tap2(T('recount'));
      await p.waitForSelector(T('not-found'));
      await p.waitForTimeout(1500);
      await p.tap2(T('not-found'));
      await p.waitForTimeout(900);
      await p.tap2(T('not-found'));
      await p.waitForSelector(T('results-ok'));
      await p.waitForTimeout(400);
      const said = await report();
      const sec = Number(said.match(/сверка (\d+) с/)?.[1]);
      eq('and its seconds and hints are counted from the beginning', [sec >= before.sec + 3, sec < before.sec + 15, /подсказок визора: 1,/.test(said), await kept()], [true, true, true, null]);
      eq('evening: no page errors', p.errors, []);
      await p.context().close();
    },
    async whomToBelieve() { // day 1, the client who counted wrong at home: the rule is in sight, the button names who comes
      const p = await open(PHONE);
      await p.tap2(T('new'));
      await steps(p, (s) => s === 'shift');
      await p.bank('timeScale', 4);
      await p.waitForSelector(`${T('next')}:not([disabled])`);
      eq('the button names who comes', /^Следующий: К-001/.test((await p.textContent(T('next'))).trim()), true);
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'check');
      const tip = () => p.textContent('.check .w-title small');
      const before = await tip();
      await p.tap2(T('row-0'));
      const flagged = [await tip(), (await p.textContent(T('check-ok'))).trim()];
      await p.screenshot({ path: path.join(out, 'flagged.png') });
      await p.tap2(T('row-0'));
      eq('a flagged row says how to take the mark off', [/отметка снимется/.test(flagged[0]), /не так/.test(flagged[1]), (await tip()) === before], [true, true, true]);
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'enter' && sol.ticket === 'К-006');
      await p.waitForTimeout(150);
      eq('two different sums: the rule is in sight', [/Тут ровно/.test(await p.textContent('.bubble')), (await p.textContent('.source')).trim(), await p.visible(T('rule'))], [true, 'Машинка: 950\u00a0000\u00a0сум', true]);
      await p.screenshot({ path: path.join(out, 'whom-to-believe.png') });
      await p.keyboard.type((await p.bank('solution')).arg);
      await p.tap2(T('enter-ok'));
      await p.waitForTimeout(80);
      eq('and the client agrees with the machine', /сосчитали неверно/.test(await p.textContent('.card.result')), true);
      eq('whom to believe: no page errors', p.errors, []);
      await p.context().close();
    },
    async trayStaysPut() { // a tray that grows moves the buttons, and the click after the touch lands on another one
      for (const [width, height] of [[667, 375], [360, 640], [320, 568], [768, 1024], [375, 495], [320, 454]]) {
        const p = await open({ ...PHONE, viewport: { width, height } }, 2);
        await p.tap2(T('continue'));
        await steps(p, (s, sol) => s === 'shift' && sol.step === 'payout');
        await p.waitForTimeout(300);
        const y0 = (await p.locator('[data-denom="1000"]').boundingBox()).y;
        const all = await p.$$eval('[data-denom]', (cs) => cs.map((c) => c.dataset.denom));
        for (const d of all) await p.tap(`[data-denom="${d}"]`);
        const y1 = (await p.locator('[data-denom="1000"]').boundingBox()).y;
        eq(`${width}x${height}: one tap on each note, nothing moves and nothing is lost`, [digits((await p.textContent('.tray-total')).split('/')[0]), Math.round(y1 - y0)], ['388000', 0]);
        eq(`${width}x${height}: no page errors`, p.errors, []);
        await p.context().close();
      }
    },
    async lunchUnderFinger() { // at 13:00 the lunch card replaces "Next": a finger that is already down must press nothing
      const p = await open(PHONE, 2);
      await p.tap2(T('continue'));
      await steps(p, async (s, sol) => s === 'shift' && sol.step === 'shift' && (await p.ready(T('next')))); // the first client of the morning waits and is not called
      await p.bank('timeScale', 0);
      await p.waitForTimeout(300);
      const cdp = await p.context().newCDPSession(p);
      const b = await p.locator(T('next')).boundingBox();
      const finger = [{ x: b.x + b.width / 2, y: b.y + b.height / 2, id: 1 }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: finger });
      await p.bank('timeScale', 40);
      await p.waitForSelector(T('lunch-ok'), { timeout: 15000 });
      await p.waitForTimeout(400);
      eq('the lunch break takes the "next" button away', await p.visible(T('next')), false);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: finger });
      await p.waitForTimeout(200);
      eq('and the finger that was on it presses nothing', [await p.visible(T('lunch-ok')), (await p.bank('solution')).step], [true, 'shift']);
      await p.bank('timeScale', 1);
      await p.tap2(T('lunch-ok'));
      await p.waitForTimeout(100);
      eq('after lunch the reception goes on', [await p.visible(T('next')), (await p.bank('clock')) >= 840], [true, true]);
      eq('lunch: no page errors', p.errors, []);
      await p.context().close();
    },
    async titleOptions() {
      const p = await open(PHONE, 2);
      await p.tap(T('calm'));
      await p.tap(T('mute')); // the hand-made save is muted: this switches the sound on
      await p.tap2(T('continue'));
      await p.waitForTimeout(100);
      const st = await p.bank('state');
      eq('the boxes on the title work for a saved game too', [st.calm, st.muted], [true, false]);
      await p.tap2(T('open'));
      await p.reload();
      await p.waitForTimeout(350);
      eq('and are remembered', [await p.isChecked(T('calm')), await p.isChecked(T('mute'))], [true, false]);
      eq('options: no page errors', p.errors, []);
      await p.context().close();
    },
    async shop() {
      const p = await open(PHONE, 2);
      await p.tap2(T('continue'));
      await steps(p, (s) => s === 'build');
      await p.waitForTimeout(300);
      const rich = (await p.bank('state')).fund;
      const chairs = async () => (await p.bank('state')).layout.filter((x) => x.id === 'chair').length;
      const tapCell = async (x, y) => { const c = await cell(p, x, y); await p.touchscreen.tap(c.x, c.y); };
      await p.tap2(T('cat-chair'));
      await tapCell(11, 7);
      await p.waitForTimeout(80);
      eq('a chair cannot stand where the board is not seen', [await chairs(), /не видно табло/.test(await p.textContent('.toasts'))], [3, true]);
      await tapCell(3, 2);
      await tapCell(3, 2);
      await p.waitForTimeout(500);
      eq('a double tap buys one chair and asks nothing', [await chairs(), (await p.bank('state')).fund, await p.visible(T('return'))], [4, rich - 250000, false]);
      await tapCell(3, 2);
      await p.waitForTimeout(300);
      eq('a tap on it offers to return it', await p.visible(T('return')), true);
      await p.tap(T('return'));
      const b = await p.locator('.actions.dock').boundingBox();
      await p.touchscreen.tap(b.x + b.width * 0.75, b.y + b.height * 0.6); // the second tap of a nervous finger
      await p.waitForTimeout(100);
      eq('a double tap on "return" gives the money back once and does not end the day', [await chairs(), (await p.bank('state')).fund, await p.bank('screen')], [3, rich, 'build']);
      await p.tap2(T('build-done'));
      await p.waitForTimeout(100);
      eq('the button below ends the day', [await p.bank('screen'), (await p.bank('state')).day], ['morning', 3]);
      eq('shop: no page errors', p.errors, []);
      await p.context().close();
    },
    async badNewsStays() {
      const p = await open(PHONE, 2);
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.op === 'withdraw' && sol.step === 'check' && sol.arg === null);
      await p.waitForTimeout(3500); // the praise for the greeting is gone
      await p.tap(T('row-1'));
      await p.tap(T('check-ok'));
      await p.waitForTimeout(80);
      const said = await p.textContent('.toast.bad');
      await steps(p, async () => (await p.visible('.toast.ok')) || (await served(p)) >= 7 || !(await p.visible('.toast.bad')) || /Клиент/.test(await p.evaluate(() => document.querySelector('.bubble')?.textContent ?? '')));
      eq('an explanation of a mistake is long and stays', said.length > 40, true);
      const id = (await p.bank('solution')).step;
      for (let i = 0; i < 12 && (await p.bank('screen')) === 'shift'; i++) { await p.bank('step'); await p.waitForTimeout(12); }
      eq(`praise does not push it off the screen (was at ${id})`, [await p.visible('.toast.bad'), await p.visible('.toast.ok')], [true, false]);
      eq('bad news: no page errors', p.errors, []);
      await p.context().close();
    },
    async leavers() {
      const p = await open(PHONE, 3);
      await p.tap2(T('continue'));
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'greet');
      const left = () => p.evaluate(() => { try { return JSON.parse(localStorage.getItem('bank-teller-playlog-v1')).clients.filter((c) => c.left).map((c) => c.ticket); } catch { return []; } });
      await p.bank('timeScale', 60);
      let said = '';
      for (let i = 0; i < 200 && !said; i++) { await p.waitForTimeout(50); said = (await p.textContent('.toasts')).match(/К-\d+ не дождался и ушёл/)?.[0] ?? ''; }
      await p.bank('timeScale', 0);
      eq('a client who gives up is announced while the hall is hidden', !!said, true);
      const gone = await left();
      eq('and is in the report at once', gone.length > 0 && said.startsWith(gone[0]), true);
      await p.reload();
      await p.waitForTimeout(350);
      await p.tap2(T('continue'));
      await p.waitForTimeout(200);
      await steps(p, (s) => s === 'results');
      const all = await left();
      eq('after a reload nobody has left twice', all.length, new Set(all).size);
      const lost = Number((await p.textContent('.card.results')).match(/не дождавшись\s*(\d+)/)[1]);
      eq('the report and the results agree', all.length, lost);
      eq('leavers: no page errors', p.errors, []);
      await p.context().close();
    },
    async examAndFinal() {
      const p = await open(PHONE, 5);
      await p.tap2(T('continue'));
      const card = () => p.evaluate(() => document.querySelector('.card.result')?.textContent ?? '');
      await steps(p, async () => /Экзамен/.test(await card()));
      eq('an exam card names the outcome and no money', [/Верно!/.test(await card()), /в фонд/.test(await card())], [true, false]);
      await steps(p, (s, sol) => s === 'shift' && sol.step === 'greet');
      let wrong = '';
      for (let i = 0; i < 40 && !wrong; i++) { // spoil whatever can be spoiled
        const sol = await p.bank('solution');
        await p.waitForTimeout(270);
        if (sol.step === 'talk') await p.tap(T('talk-1'));
        else if (sol.step === 'choose') await p.tap(T('opt-1'));
        else await p.bank('step');
        const text = await card();
        if (/С ошибкой/.test(text)) wrong = text;
        else if ((await p.bank('screen')) !== 'shift') break;
      }
      eq('a wrong answer at the exam says what was wrong', wrong.length > 60, true);
      await steps(p, (s) => s === 'final');
      await p.waitForTimeout(300);
      await p.tap(T('restart'));
      await p.tap(T('restart'));
      await p.waitForTimeout(80);
      eq('"Start again" asks first, a double tap changes nothing', await p.bank('screen'), 'final');
      await p.waitForTimeout(750);
      await p.tap(T('restart'));
      await p.waitForTimeout(80);
      eq('the second answer starts a new week', [await p.bank('screen'), await p.visible(T('continue'))], ['title', false]);
      eq('exam: no page errors', p.errors, []);
      await p.context().close();
    },
  };
  const filter = process.argv[3] || '';
  const todo = Object.entries(jobs).filter(([n]) => n.includes(filter));
  const worker = async () => {
    for (let j = todo.shift(); j; j = todo.shift()) await j[1]().catch((e) => { results.push(false); console.log(`FAIL ${j[0]}: ${String(e).split('\n')[0]} (line ${(String(e.stack).match(/checks\.cjs:(\d+)/g) || []).map((x) => x.slice(11)).join(' < ')})`); });
  };
  await Promise.all(Array.from({ length: 6 }, worker)); // more side by side starve each other and the timing checks lie
  await browser.close();
  const bad = results.filter((r) => !r).length;
  console.log(bad ? `${bad} of ${results.length} checks failed` : `all ${results.length} checks passed`);
  process.exit(bad ? 1 : 0);
})();
