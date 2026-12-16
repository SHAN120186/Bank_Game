/*
 * Runs every end-to-end script of this folder, one after another: `npm run e2e`.
 *
 * A script is any `tests/e2e/<name>.cjs` whose name does not start with "_" (those are helpers).
 * A new script is picked up by being there; nothing has to be listed. `smoke` runs first, the
 * rest in alphabetical order. Every script runs even when an earlier one failed, and the run
 * fails when any of them did.
 *
 *   npm run e2e                 all scripts
 *   npm run e2e -- combat ui    only the named ones
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = __dirname;
const wanted = process.argv.slice(2).map((name) => name.replace(/\.cjs$/, ''));
const all = fs
  .readdirSync(dir)
  .filter((file) => file.endsWith('.cjs') && !file.startsWith('_'))
  .map((file) => file.slice(0, -4))
  .sort((a, b) => (a === 'smoke' ? -1 : b === 'smoke' ? 1 : a < b ? -1 : a > b ? 1 : 0));

const unknown = wanted.filter((name) => !all.includes(name));
if (unknown.length > 0) {
  console.error(`No such e2e script: ${unknown.join(', ')}. Known: ${all.join(', ')}`);
  process.exit(1);
}
const selected = wanted.length > 0 ? all.filter((name) => wanted.includes(name)) : all;

const failed = [];
for (const name of selected) {
  console.log(`\n=== e2e: ${name} ===`);
  const run = spawnSync(process.execPath, [path.join(dir, `${name}.cjs`)], { stdio: 'inherit' });
  if (run.status !== 0) failed.push(name);
}

console.log(`\n=== e2e: ${selected.length - failed.length}/${selected.length} scripts passed${failed.length > 0 ? `; failed: ${failed.join(', ')}` : ''} ===`);
process.exit(failed.length === 0 ? 0 : 1);
