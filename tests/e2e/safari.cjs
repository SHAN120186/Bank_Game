// The same game in the engine of Safari (WebKitGTK): Playwright's own WebKit cannot be downloaded everywhere.
//
//   apt-get install webkit2gtk-driver xvfb     once
//   node tests/e2e/safari.cjs [outDir]         every day of the week on a phone screen, then real presses
//   FILE=dist/index.html                       the page to test
//
// It is not an iPhone: no fingers, no on-screen keyboard, no sound.
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { audit } = require('./audit.cjs');
const { put, KEY } = require('./save.cjs');

const BROWSER = '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser';
const FILE = process.env.FILE || path.join(__dirname, '..', '..', 'dist', 'index.html');
const out = process.argv[2] || path.join(__dirname, '..', '..', 'dist', 'safari');
const GAME = fs.readFileSync(FILE);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? `ok   ${name}` : `FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

/** A minimal WebDriver client with its own screen. */
async function launch(n) {
  const port = 4600 + n;
  const display = `:${160 + n}`;
  const call = (method, url, body) =>
    new Promise((ok, no) => {
      const data = body === undefined ? '' : JSON.stringify(body);
      const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res) => {
        let t = '';
        res.on('data', (d) => (t += d));
        res.on('end', () => {
          const v = JSON.parse(t).value;
          if (v && v.error) no(new Error(`${url}: ${v.message}`));
          else ok(v);
        });
      });
      r.on('error', no);
      r.end(data);
    });
  const x = spawn('Xvfb', [display, '-screen', '0', '1200x1000x24'], { stdio: 'ignore' });
  await wait(700);
  const env = { ...process.env, DISPLAY: display, WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: '1', LIBGL_ALWAYS_SOFTWARE: '1', NO_AT_BRIDGE: '1', GDK_BACKEND: 'x11' };
  for (const k of Object.keys(env)) if (/_proxy$/i.test(k)) delete env[k];
  const d = spawn('WebKitWebDriver', [`--port=${port}`, '--host=127.0.0.1'], { env, stdio: 'ignore' });
  await wait(700);
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: BROWSER, args: ['--automation'] } } } });
  const at = `/session/${s.sessionId}`;
  return {
    go: (url) => call('POST', `${at}/url`, { url }),
    js: (script, ...args) => call('POST', `${at}/execute/sync`, { script, args }),
    size: (width, height) => call('POST', `${at}/window/rect`, { x: 0, y: 0, width, height }),
    shot: async (file) => fs.writeFileSync(file, Buffer.from(await call('GET', `${at}/screenshot`), 'base64')),
    refresh: () => call('POST', `${at}/refresh`, {}),
    actions: (actions) => call('POST', `${at}/actions`, { actions }),
    type: async (css, text) => call('POST', `${at}/element/${Object.values(await call('POST', `${at}/element`, { using: 'css selector', value: css }))[0]}/value`, { text }),
    close: async () => {
      await call('DELETE', at).catch(() => {});
      d.kill();
      x.kill();
    },
  };
}

/** One day by the right moves, in a frame of the size of a phone: errors and layout of every screen. */
async function playDay(w, base, day, W, H) {
  const dir = path.join(out, `d${day}-${W}x${H}`);
  fs.mkdirSync(dir, { recursive: true });
  const f = (body, ...a) => w.js(`const F = document.getElementById('g'); const Win = F.contentWindow; const D = F.contentDocument; ${body}`, ...a);
  await w.size(Math.max(500, W + 60), H + 120);
  await w.go(`${base}/?${W}x${H}`);
  if (day > 1) await w.js(`(${put.toString()})(arguments[0])`, [KEY, day, 4242 + day]);
  await f(`F.src = '/game';`);
  await wait(900);
  await f(`Win.__errs = []; for (const t of ['error', 'unhandledrejection']) Win.addEventListener(t, (e) => Win.__errs.push(String(e.message || e.reason)));`);
  const seen = new Map();
  const look = async (name) => {
    if (seen.has(name)) return;
    await wait(120);
    seen.set(name, JSON.parse(await f(`return Win.eval(arguments[0]);`, `(() => { ${audit.toString()}; return JSON.stringify(audit()); })()`)).bad);
    await w.shot(path.join(dir, `${name}.png`));
  };
  await look('title');
  if (day > 1) await f(`D.querySelector('[data-test="continue"]').click();`);
  const t0 = Date.now();
  let served = null;
  while (Date.now() - t0 < 100000) {
    const s = JSON.parse(await f(`const B = Win.__BANK__; const s = B.solution(); const has = (t) => !!D.querySelector('[data-test="' + t + '"]');
      return JSON.stringify({ op: s.op, step: s.step, scr: B.screen(), day: B.state() ? B.state().day : 0, last: B.state() ? B.state().history.at(-1) : null, over: has('result-ok') ? 'result' : has('lunch-ok') ? 'lunch' : '' });`));
    if (s.last && s.last.day === day) served = { served: s.last.served, diff: s.last.diff };
    if (s.day > day) break;
    const name = s.scr === 'shift' ? s.over || (s.op ? `${s.op}-${s.step}` : '') : s.scr;
    if (name) await look(name);
    if (s.scr === 'final') break;
    await f(`Win.__BANK__.timeScale(${s.scr === 'shift' && !s.op ? 30 : 1}); Win.__BANK__.step();`);
    await wait(25);
    if (s.scr === 'reconcile') {
      await wait(1700);
      await look('recount');
    }
  }
  const bad = [...seen].filter(([, v]) => v.length).map(([k, v]) => `${k}: ${v.join(', ')}`);
  eq(`day ${day} at ${W}x${H}: ${seen.size} screens, ${served ? served.served : 0} clients, the drawer is right`, served && served.diff, 0);
  eq(`day ${day}: layout`, bad, []);
  eq(`day ${day}: no page errors`, JSON.parse(await f(`return JSON.stringify(Win.__errs);`)), []);
}

/** Real presses on the real buttons: the keypad, the tray, a note, the shop, a reload. */
async function presses(w, base) {
  await w.size(460, 760);
  await w.go(`${base}/game`);
  await w.js(`(${put.toString()})(arguments[0])`, [KEY, 2, 4244]);
  await w.refresh();
  await wait(900);
  await w.js('window.__errs = []; addEventListener("error", (e) => __errs.push(e.message));');
  const tap = (x, y, n = 1) => w.actions([{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', duration: 0, x, y }, ...Array.from({ length: n }, () => [{ type: 'pointerDown', button: 0 }, { type: 'pause', duration: 40 }, { type: 'pointerUp', button: 0 }, { type: 'pause', duration: 60 }]).flat()] }]);
  const press = async (css, n) => {
    const p = await w.js('const r = document.querySelector(arguments[0]).getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];', css);
    await tap(p[0], p[1], n);
    await wait(60);
  };
  const shown = async (css) => {
    for (let i = 0; i < 100 && !(await w.js('return !!document.querySelector(arguments[0])', css)); i++) await wait(30);
    await wait(350);
  };
  const until = async (cond) => {
    for (let i = 0; i < 1500; i++) {
      if (await w.js(`const s = __BANK__.solution(); return ${cond}`)) return;
      await w.js('__BANK__.timeScale(__BANK__.solution().step === "shift" ? 30 : 1); __BANK__.step();');
      await wait(15);
    }
    throw new Error(`never happened: ${cond}`);
  };
  const digits = async (css) => (await w.js('return document.querySelector(arguments[0]).textContent.split("/")[0]', css)).replace(/\D/g, '');
  const F = '[data-test="field"]';
  await press('[data-test="continue"]');
  eq('a press on the title', await w.js('return __BANK__.screen()'), 'morning');
  await until('s.step === "enter"');
  await shown('[data-key="4"]');
  const right = String(await w.js('return __BANK__.solution().arg'));
  for (const d of right) await press(`[data-key="${d}"]`);
  eq('every press is one digit', await digits(F), right);
  await press('[data-key="⌫"]');
  await press(`[data-key="${right.slice(-1)}"]`, 2);
  eq('two quick presses are two digits', await digits(F), right + right.slice(-1));
  await press('[data-key="⌫"]');
  await press('[data-test="enter-ok"]');
  await shown('[data-denom="1000"]');
  for (const d of [200000, 100000, 50000, 20000, 10000, 5000, 2000, 1000]) await press(`[data-denom="${d}"]`);
  eq('one press on each note', await digits('.tray-total'), '388000');
  await press('[data-test="by-10"]');
  await press('[data-denom="200000"]');
  eq('ten at once', await digits('.tray-total'), '2388000');
  await press('[data-test="note"]');
  await wait(450); // a dialog that has just opened ignores the second half of a double tap
  await w.type('[data-test="note-text"]', 'проверка 123');
  await press('[data-test="note-save"]');
  await wait(150);
  eq('a note is saved', await w.js('return JSON.parse(localStorage.getItem("bank-teller-playlog-v1")).notes.map((n) => n.text)'), ['проверка 123']);
  await until('__BANK__.screen() === "build"');
  await shown('[data-test="cat-chair"]');
  const fund = await w.js('return __BANK__.state().fund');
  await press('[data-test="cat-chair"]');
  await wait(400);
  const cell = await w.js('const r = document.querySelector("canvas.hall").getBoundingClientRect(); const t = Math.min(r.width / 12.6, r.height / 10.3); return [Math.round(r.left + (r.width - t * 12) / 2 + 3.5 * t), Math.round(r.top + (r.height - t * 10.3) / 2 + 4.1 * t)];');
  await tap(cell[0], cell[1]);
  await wait(200);
  eq('a chair is bought by a press in the hall', (await w.js('return __BANK__.state().fund')) - fund, -250000);
  eq('no page errors', await w.js('return window.__errs'), []);
  await w.refresh();
  await wait(900);
  eq('the save survives a reload', await w.js('return document.querySelector("[data-test=continue]").textContent.trim()'), 'Продолжить · день 2');
}

(async () => {
  const srv = http.createServer((q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8');
    const [, W, H] = q.url.match(/\?(\d+)x(\d+)/) || [];
    r.end(W ? `<!doctype html><body style="margin:0;background:#444"><iframe id="g" style="border:0;width:${W}px;height:${H}px;display:block"></iframe>` : GAME);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const jobs = [
    (w) => playDay(w, base, 5, 390, 664),
    (w) => playDay(w, base, 4, 320, 568),
    (w) => playDay(w, base, 3, 667, 375),
    (w) => playDay(w, base, 2, 360, 640),
    (w) => playDay(w, base, 1, 375, 553),
    (w) => presses(w, base),
  ];
  await Promise.all(
    [1, 2, 3].map(async (n) => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const w = await launch(n);
        try {
          await job(w);
        } catch (e) {
          failed++;
          console.log(`FAIL ${e.message}`);
          await w.shot(path.join(out, `crash-${n}.png`)).catch(() => {});
        }
        await w.close();
        await wait(300);
      }
    }),
  );
  srv.close();
  console.log(failed ? `${failed} checks failed` : 'all passed in the engine of Safari');
  process.exit(failed ? 1 : 0);
})();
