// Plays single days side by side with real input on different screens (see real.cjs) and prints one line per run.
// Usage: node tests/e2e/matrix.cjs [outDir] [filter]
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');

const out = process.argv[2] || path.join(__dirname, '..', '..', 'dist', 'matrix');
const filter = process.argv[3] || '';
const day = (n) => ({ START: n, DAYS: n });
const RUNS = [
  ['phone-d1', { MODE: 'touch', VIEW: '360x640', SEED: 1, ...day(1) }],
  ['phone-d2', { MODE: 'touch', VIEW: '390x664', SEED: 2, ...day(2) }],
  ['phone-d3', { MODE: 'touch', VIEW: '360x640', SEED: 3, ...day(3) }],
  ['phone-d4', { MODE: 'touch', VIEW: '412x730', SEED: 4, ...day(4) }],
  ['phone-d5', { MODE: 'touch', VIEW: '390x664', SEED: 5, ...day(5) }],
  ['iphone-d1', { MODE: 'ios', VIEW: '390x664', SEED: 31, ...day(1) }],
  ['iphone-d2', { MODE: 'ios', VIEW: '375x548', SEED: 32, ...day(2) }],
  ['iphone-d4', { MODE: 'ios', VIEW: '402x681', SEED: 33, WRONG: 0.2, ...day(4) }],
  ['iphone-d5', { MODE: 'ios', VIEW: '375x629', SEED: 34, ...day(5) }],
  ['small-d1', { MODE: 'touch', VIEW: '320x568', SEED: 6, ...day(1) }],
  ['small-d2', { MODE: 'touch', VIEW: '320x568', SEED: 21, WRONG: 0.3, ...day(2) }],
  ['small-d3', { MODE: 'touch', VIEW: '375x553', SEED: 7, ...day(3) }],
  ['tall-d2', { MODE: 'touch', VIEW: '390x844', SEED: 8, ...day(2) }],
  ['side-d2', { MODE: 'touch', VIEW: '667x375', SEED: 2, WRONG: 0.3, ...day(2) }],
  ['side-d3', { MODE: 'touch', VIEW: '740x360', SEED: 9, ...day(3) }],
  ['side-d4', { MODE: 'touch', VIEW: '844x340', SEED: 22, WRONG: 0.3, ...day(4) }],
  ['tablet-d4', { MODE: 'touch', VIEW: '768x1024', SEED: 10, ...day(4) }],
  ['keys-d1', { MODE: 'keys', VIEW: '1366x768', SEED: 11, ...day(1) }],
  ['keys-d2', { MODE: 'keys', VIEW: '1366x657', SEED: 12, ...day(2) }],
  ['keys-d3', { MODE: 'keys', VIEW: '1024x600', SEED: 13, ...day(3) }],
  ['mouse-d5', { MODE: 'mouse', VIEW: '1920x969', SEED: 14, ...day(5) }],
  ['wrong-d1', { MODE: 'touch', VIEW: '360x640', SEED: 15, WRONG: 0.4, ...day(1) }],
  ['wrong-d2', { MODE: 'touch', VIEW: '390x664', SEED: 16, WRONG: 0.4, PRESET: 'small', ...day(2) }],
  ['wrong-d3', { MODE: 'keys', VIEW: '1366x768', SEED: 17, WRONG: 0.4, PRESET: 'large', ...day(3) }],
  ['wrong-d4', { MODE: 'touch', VIEW: '360x640', SEED: 18, WRONG: 0.4, ...day(4) }],
  ['wrong-d5', { MODE: 'touch', VIEW: '390x844', SEED: 19, WRONG: 0.4, PRESET: 'small', ...day(5) }],
  ['giveup-d1', { MODE: 'touch', VIEW: '360x640', SEED: 23, WRONG: 0.5, GIVEUP: 1, ...day(1) }],
  ['giveup-d2', { MODE: 'mouse', VIEW: '1366x657', SEED: 24, WRONG: 0.5, GIVEUP: 1, ...day(2) }],
  ['hopeless-d4', { MODE: 'mouse', VIEW: '1366x768', SEED: 20, WRONG: 1, ...day(4) }],
].filter(([n]) => n.includes(filter));

const queue = [...RUNS];
const bad = [];
function next() {
  const job = queue.shift();
  if (!job) return Promise.resolve();
  const [name, env] = job;
  const dir = path.join(out, name);
  fs.rmSync(dir, { recursive: true, force: true });
  return new Promise((done) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'real.cjs'), dir], { env: { ...process.env, ...Object.fromEntries(Object.entries(env).map(([k, v]) => [k, String(v)])) } });
    let text = '';
    p.stdout.on('data', (d) => (text += d));
    p.stderr.on('data', (d) => (text += d));
    const kill = setTimeout(() => p.kill('SIGKILL'), 240000);
    p.on('close', (code) => {
      clearTimeout(kill);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'log.txt'), text);
      let s = null;
      try { s = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8')); } catch { /* the run crashed */ }
      const lay = s ? Object.entries(s.layout).filter(([, v]) => v.bad.length).map(([k, v]) => `${k}: ${v.bad.join(', ')}`) : [];
      if (!s || code || lay.length) bad.push(name);
      const scroll = s ? Object.entries(s.layout).filter(([k, v]) => v.scroll > 0 && /^(deposit|withdraw|exchange|utility|complaint)/.test(k)).map(([k, v]) => `${k} ${v.scroll}`) : [];
      console.log(`${code ? 'FAIL' : 'ok  '} ${name.padEnd(12)} ${s ? `${s.mode} ${s.view} · ${s.clients} clients, ${s.mistakes} wrong, vault ${s.topUps}, cash ${s.recon.join(' / ')}, ${s.seconds} s` : text.trim().split('\n').slice(0, 3).join(' | ')}`);
      if (s) for (const e of s.errors) console.log('       error:  ' + e.slice(0, 220));
      for (const l of lay) console.log('       layout: ' + l.slice(0, 220));
      if (scroll.length) console.log('       step needs scrolling: ' + scroll.join(', '));
      done(next());
    });
  });
}
Promise.all(Array.from({ length: Math.max(1, Math.min(4, os.cpus().length)) }, next)).then(() => {
  console.log(bad.length ? `FAILED: ${bad.join(', ')}` : `all ${RUNS.length} runs passed`);
  process.exit(bad.length ? 1 : 0);
});
