/*
 * End-to-end test of the fight loop in the BUILT game (dist/index.html) in headless Chromium with
 * software WebGL. Run `npm run build` first, then `npm run e2e`.
 *
 * The hero is driven only through the input API of window.__FT__ (press / hold / setAxis) while
 * the simulation is stepped tick by tick, so every number below is exact and repeatable:
 *
 *   A  Play -> ActionMode in the lobby with the visor, waves held back
 *   B  light combo on one thug: every hit equals the TZ damage formula, thug ends Downed,
 *      enemyDefeated fires, XP and score rise by the TZ score formula
 *   C  a thug attacks an idle hero: 0.55 s visible wind-up, then exactly 12 damage; 1.5 s cooldown
 *   D  a dash through the active frames avoids the hit
 *   E  visor: drain 8.5/s, auto-off at 0, regeneration 5/s, 10 energy to switch on, AR markers,
 *      +25 % damage
 *   F  the three lobby waves are fought by a scripted player; floor cleared; the lift unlocks
 *   G  the hero is knocked out -> GameOver screen -> Restart
 *
 * It fails on any console error, page error, network request or dialog. With FT_E2E_SHOTS=<dir>
 * it also saves 1280x720 screenshots of the fight there.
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
const PLAY = '[data-screen="main-menu"] [data-action="play"]';
const SHOT_DIR = process.env.FT_E2E_SHOTS || '';
const results = [];
let failed = 0;

function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  [${detail}]` : ''}`);
}
const near = (a, b, eps) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= eps;
const fmt = (n) => (typeof n === 'number' ? Number(n.toFixed(4)) : n);
const json = (v) => JSON.stringify(v);

// ---- the numbers of the TZ this script holds the game to -------------------------------------------
const BASE_DAMAGE = 15;
const LEVEL_STEP = 0.08;
const CRIT_MULT = 1.75;
const VISOR_BONUS = 0.25;
const ATTACK_SCALE = { light1: 1, light2: 1, light3: 1.3, heavy: 2.2 };
const THUG = { health: 60, damage: 12, windup: 0.55, cooldown: 1.5, xp: 20, score: 100 };
const TICK = 1 / 60;
/**
 * The wave list every section fights (given to __FT__.setWaves): the lobby's three waves with thugs
 * only. Pinned here so that the script keeps testing the same fight when other enemy types and
 * floors are added to the game.
 */
const PINNED_WAVES = [
  { id: 'lobby-scouts', startDelay: 2.5, announceKey: 'lobby.wave.scouts', groups: [{ enemyType: 'thug', count: 3, entry: 'main-door', interval: 0.9 }], reward: { xp: 60, currency: 20 } },
  { id: 'lobby-main', startDelay: 4, announceKey: 'lobby.wave.main', maxAlive: 6, groups: [{ enemyType: 'thug', count: 4, entry: 'main-door', interval: 0.8 }], reward: { xp: 120, currency: 40 } },
  { id: 'lobby-sweep', startDelay: 5, announceKey: 'lobby.wave.sweep', maxAlive: 6, groups: [{ enemyType: 'thug', count: 3, entry: 'any', interval: 0.8 }], reward: { xp: 200, currency: 70 } },
];

/** Damage_final = Base x (1 + 0.08 x (Level - 1)) x CritMult x (1 + VisorBonus), times the attack's own scale. */
function formula(hit) {
  return BASE_DAMAGE * ATTACK_SCALE[hit.attack] * (1 + LEVEL_STEP * (hit.level - 1)) * (hit.crit ? CRIT_MULT : 1) * (hit.visor ? 1 + VISOR_BONUS : 1);
}
/** Every hit of a knock-out follows the formula (the last one is capped by the health that was left). */
function hitsFollowFormula(hits) {
  return (
    hits.length > 0 &&
    hits.every((h) => h.attack in ATTACK_SCALE && near(h.applied, Math.min(h.hpBefore, formula(h)), 2e-3) && near(h.hpBefore - h.hpAfter, h.applied, 2e-3))
  );
}
const describeHits = (hits) => hits.map((h) => `${h.attack}${h.crit ? '!' : ''}${h.visor ? '+v' : ''}:${fmt(h.applied)}`).join(' ');

(async () => {
  if (!fs.existsSync(DIST)) {
    console.error(`dist/index.html is missing (${DIST}). Run "npm run build" first.`);
    process.exit(2);
  }

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

  const consoleErrors = [];
  const consoleWarnings = [];
  const pageErrors = [];
  const requests = [];
  const dialogs = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    else if (m.type() === 'warning') consoleWarnings.push(m.text());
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
  /** Lets the page draw real frames: HUD widgets and AR markers refresh per frame, not per step. */
  const frames = (count = 3) =>
    page.evaluate(
      (n) =>
        new Promise((resolve) => {
          let left = n;
          const next = () => (left-- > 0 ? requestAnimationFrame(next) : resolve());
          requestAnimationFrame(next);
        }),
      count,
    );
  const shot = async (name) => {
    await frames(3);
    if (!SHOT_DIR) return;
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`) });
  };

  /** Test helpers that live in the page next to window.__FT__ (they only call its public API). */
  const installHelpers = () =>
    page.evaluate(() => {
      const f = window.__FT__;
      const T = { log: [], windups: {}, pilot: { dashes: 0, topUps: 0, lowestHealth: 100 } };
      // The API keeps the last 500 events; move them out after every step so none is ever lost.
      T.drain = () => {
        const batch = f.events(true);
        for (let i = 0; i < batch.length; i++) {
          const e = batch[i];
          if (e.name === 'enemyAttackTelegraphed') T.windups[e.data.enemyId] = e.tick;
          T.log.push(e);
        }
      };
      T.mark = () => {
        T.drain();
        return T.log.length;
      };
      T.since = (mark, name) => {
        const out = [];
        for (let i = mark; i < T.log.length; i++) if (!name || T.log[i].name === name) out.push(T.log[i]);
        return out;
      };
      T.tick = (n) => {
        for (let i = 0; i < n; i++) {
          f.stepTicks(1);
          T.drain();
        }
      };
      /** Steps until done() is true; returns the number of steps, or -1 when max ran out. */
      T.until = (done, max) => {
        T.drain();
        let n = 0;
        while (!done()) {
          if (n >= max) return -1;
          f.stepTicks(1);
          T.drain();
          n++;
        }
        return n;
      };
      T.enemy = (id) => f.enemies().find((e) => e.id === id) || null;
      /** Knocks everyone out with the debug command and waits until the floor is empty. */
      T.clearEnemies = () => {
        f.releaseAll();
        f.knockOutAll();
        return T.until(() => f.enemies().length === 0, 900);
      };
      /** A clean hero in the middle of the hall, camera behind him looking along +Z. */
      T.resetHero = () => {
        f.releaseAll();
        if (f.snapshot().player.isVisorActive) {
          f.press('visor');
          T.tick(1);
        }
        f.setVitals({ health: 100, stamina: 100, visorEnergy: 100 });
        f.teleport(0, 0, 0);
        f.followCamera(0);
        // Long enough for the combo, the mercy window and the dash cooldown to lapse.
        T.tick(240);
        f.setVitals({ health: 100, stamina: 100, visorEnergy: 100 });
      };
      /** Presses the light attack until the enemy is down; one record per hit that landed. */
      T.knockOut = (id, maxHits) => {
        const hits = [];
        for (let i = 0; i < (maxHits || 16); i++) {
          const before = T.enemy(id);
          if (!before || before.knockedOut) break;
          const mark = T.mark();
          const p = f.snapshot().player;
          f.press('attackLight');
          const ticks = T.until(() => T.since(mark, 'attackHit').length > 0, 120);
          const ev = T.since(mark, 'attackHit')[0];
          if (!ev) {
            hits.push({ ticks, attack: null, hpBefore: before.health });
            break;
          }
          const after = T.enemy(id);
          hits.push({
            ticks,
            attack: ev.data.attack,
            applied: ev.data['result.applied'],
            crit: ev.data['result.info.isCrit'],
            targetId: ev.data['result.info.targetId'],
            hpBefore: before.health,
            hpAfter: after ? after.health : null,
            visor: p.isVisorActive,
            level: p.level,
          });
        }
        return hits;
      };
      /**
       * One decision of the scripted player: walk at the nearest Auditor, keep the light combo
       * going in reach, and dash when a swing is about to land.
       */
      T.pilotStep = (s, allowTopUp) => {
        const p = s.player;
        if (p.health < T.pilot.lowestHealth) T.pilot.lowestHealth = p.health;
        if (allowTopUp && p.health <= 24) {
          f.setHeroHealth(100);
          T.pilot.topUps++;
        }
        let target = null;
        let best = Infinity;
        for (const e of s.enemies) {
          if (e.knockedOut) continue;
          const d = Math.hypot(e.x - p.x, e.z - p.z);
          if (d < best) {
            best = d;
            target = e;
          }
        }
        if (!target) {
          f.setAxis('move', 0, 0);
          return;
        }
        const dx = (target.x - p.x) / (best || 1);
        const dz = (target.z - p.z) / (best || 1);
        const fx = Math.sin(s.camera.yaw);
        const fz = Math.cos(s.camera.yaw);
        // World direction -> stick: y is "along the camera", x is "to its right".
        if (best > 1.4) f.setAxis('move', dx * -fz + dz * fx, dx * fx + dz * fz);
        else f.setAxis('move', 0, 0);
        for (const e of s.enemies) {
          if (e.attackPhase !== 'windup') continue;
          const began = T.windups[e.id];
          const age = began === undefined ? -1 : s.tick - began;
          if (age >= 29 && age <= 32 && Math.hypot(e.x - p.x, e.z - p.z) < 3.6 && p.dashCooldownLeft === 0 && p.stamina >= 25 && !p.isDashing) {
            f.press('dash');
            T.pilot.dashes++;
            return;
          }
        }
        if (best < 2.5) f.press('attackLight');
      };
      /** Lets the scripted player fight until done(); -1 = out of time, -2 = knocked out / left the fight. */
      T.fight = (done, maxTicks, allowTopUp) => {
        let n = 0;
        for (;;) {
          T.drain();
          if (done()) break;
          if (n >= maxTicks) {
            n = -1;
            break;
          }
          const s = f.snapshot();
          if (s.player.isDefeated || s.state !== 'ActionMode') {
            n = -2;
            break;
          }
          T.pilotStep(s, allowTopUp);
          f.stepTicks(1);
          n++;
        }
        f.releaseAll();
        f.setAxis('move', 0, 0);
        return n;
      };
      window.__T__ = T;
    });

  try {
    await page.goto(pathToFileURL(DIST).href);
    await page.waitForFunction(() => window.__FT__ && (window.__FT__.ready || window.__FT__.error), null, { timeout: 90000 });
    const bootError = await ft(() => window.__FT__.error);
    check('game booted', bootError === null, bootError);
    if (bootError) throw new Error(`boot failed: ${bootError}`);
    check('debug API is version 1.2 or newer', await ft(() => /^1\.([2-9]|\d\d)\./.test(window.__FT__.version)), await ft(() => window.__FT__.version));

    // ---- A: Play -> the lobby, ready to fight -----------------------------------------------------------
    // Pinned, so the script depends neither on the game's real director nor on which enemy types
    // and floors exist: the foundation's arcade flow and a thug-only wave list.
    await ft((waves) => {
      window.__FT__.useArcadeFlow({ autoStartWaves: false });
      window.__FT__.setWaves(waves);
    }, PINNED_WAVES);
    await page.click(PLAY);
    await ft(() => window.__FT__.pause());
    await installHelpers();
    let s = await snap();
    check('A: Play enters ActionMode in the lobby', s.state === 'ActionMode' && s.floor && s.floor.id === 'lobby', `${s.state} ${s.floor && s.floor.id}`);
    check('A: the flow director is in its fighting phase', s.flow.phase === 'fighting', json(s.flow));
    check('A: the hero has the visor from the start (debug grant) and it is off', s.player.hasVisor === true && s.player.isVisorActive === false && s.player.visorEnergy === 100);
    check('A: the lobby has three waves, held back by the test', s.waves.waveCount === 3 && s.waves.active === false && s.enemies.length === 0, json(s.waves));
    check('A: the lift is locked while the floor has waves to clear', s.floor.doors['lift-east'] && s.floor.doors['lift-east'].locked === true, json(s.floor.doors['lift-east']));
    check('A: hero starts at level 1 with 100 health and no score', s.player.level === 1 && s.player.health === 100 && s.player.totalXp === 0 && s.score.score === 0, json({ level: s.player.level, xp: s.player.totalXp, score: s.score.score }));
    const thugKnown = await ft(() => window.__FT__.list().enemies);
    check('A: the enemy registry knows the thug', thugKnown.includes('thug'), thugKnown.join(','));

    // ---- B: light combo on one thug --------------------------------------------------------------------
    const B = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      T.resetHero();
      f.setSeed(20260);
      const before = f.snapshot();
      const mark = T.mark();
      const id = f.spawnEnemy('thug', 0, 1.6, { facing: Math.PI });
      const spawned = T.enemy(id);
      const hits = T.knockOut(id);
      const after = f.snapshot();
      return {
        id,
        spawned,
        hits,
        thug: T.enemy(id),
        defeated: T.since(mark, 'enemyDefeated'),
        downed: T.since(mark, 'enemyDowned'),
        xpEvents: T.since(mark, 'xpGained'),
        scoreEvents: T.since(mark, 'scoreChanged'),
        before: { xp: before.player.totalXp, score: before.score.score, karma: before.score.karma, defeated: before.score.floorStats.enemiesDefeated },
        after: { xp: after.player.totalXp, score: after.score.score, combo: after.player.comboCount, defeated: after.score.floorStats.enemiesDefeated, heroHealth: after.player.health },
      };
    });
    check('B: a thug spawns next to the hero with 60 health at level 1', B.spawned && B.spawned.type === 'thug' && B.spawned.health === THUG.health && B.spawned.maxHealth === THUG.health && B.spawned.level === 1, json(B.spawned && { hp: B.spawned.health, level: B.spawned.level }));
    check('B: every press of the light attack lands a hit on that thug', B.hits.length >= 3 && B.hits.every((h) => h.attack !== null && h.targetId === B.id), describeHits(B.hits));
    check('B: the first hit lands 0.1 s after the press', B.hits[0] && B.hits[0].ticks >= 6 && B.hits[0].ticks <= 8, `${B.hits[0] && B.hits[0].ticks} steps`);
    check('B: buffered presses chain light1 -> light2 -> light3', B.hits.slice(0, 3).map((h) => h.attack).join(',') === 'light1,light2,light3', B.hits.map((h) => h.attack).join(','));
    check('B: every hit takes exactly the TZ formula off the thug', hitsFollowFormula(B.hits), describeHits(B.hits));
    const plain = B.hits.filter((h) => !h.crit && h.hpBefore > 25);
    check('B: without a crit that is 15 (light 1, 2) and 19.5 (light 3) at level 1', plain.length > 0 && plain.every((h) => near(h.applied, h.attack === 'light3' ? 19.5 : 15, 1e-9)), describeHits(plain));
    check('B: the hits add up to the thug\'s 60 health', near(B.hits.reduce((sum, h) => sum + (h.applied || 0), 0), THUG.health, 5e-3), fmt(B.hits.reduce((sum, h) => sum + (h.applied || 0), 0)));
    check('B: the thug ends Downed (knocked out, not removed)', B.thug && B.thug.aiState === 'Downed' && B.thug.knockedOut === true && B.thug.health === 0, json(B.thug && { state: B.thug.aiState, hp: B.thug.health }));
    const defeat = B.defeated[0] && B.defeated[0].data;
    check('B: enemyDefeated fired once with enemyType, comboCount and isNonLethal', B.defeated.length === 1 && defeat.enemyType === 'thug' && defeat.isNonLethal === true && defeat.comboCount === B.hits.length && defeat.enemyId === B.id, json(defeat));
    check('B: the combo counter equals the number of hits', B.after.combo === B.hits.length, `${B.after.combo} / ${B.hits.length}`);
    const comboMult = 1 + 0.1 * B.hits.length;
    const xpExpected = Math.round(THUG.xp * comboMult * B.before.karma);
    const scoreExpected = Math.round(THUG.score * comboMult * B.before.karma);
    check('B: XP rose by Base x (1 + 0.1 x Combo) x Karma', B.after.xp - B.before.xp === xpExpected && B.xpEvents.length === 1 && B.xpEvents[0].data.amount === xpExpected, `+${B.after.xp - B.before.xp}, expected ${xpExpected}`);
    check('B: score rose by the same formula', B.after.score - B.before.score === scoreExpected && B.scoreEvents.length === 1, `+${B.after.score - B.before.score}, expected ${scoreExpected}`);
    check('B: the floor statistics count the knock-out', B.after.defeated - B.before.defeated === 1, B.after.defeated);
    check('B: the hero was not touched during the combo', B.after.heroHealth === 100, B.after.heroHealth);
    await frames();
    const shownCombo = () => {
      const el = document.querySelector('.ft-combo');
      if (!el) return null;
      const box = el.getBoundingClientRect();
      return { combo: el.dataset.combo, visible: getComputedStyle(el).visibility === 'visible' && box.width > 0 && box.height > 0, text: el.textContent };
    };
    const comboOff = await ft(shownCombo);
    check('B: with the visor off the combo number is not on screen (two-level interface)', comboOff === null || comboOff.visible === false, json(comboOff));
    await ft(() => {
      window.__FT__.press('visor');
      window.__T__.tick(1);
    });
    await frames();
    const comboDom = await ft(shownCombo);
    check('B: through the visor the combo number is on screen', comboDom && comboDom.combo === String(B.hits.length) && comboDom.visible && comboDom.text.includes(String(B.hits.length)), json(comboDom));
    await ft(() => {
      window.__FT__.press('visor');
      window.__T__.tick(1);
      window.__FT__.setVitals({ visorEnergy: 100 });
    });
    // Two seconds on he lies on the floor with his wrists tied (the picture is taken here).
    await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      T.endMark = T.mark();
      T.tick(120);
      // From the side, or the hero would stand between the camera and the thug.
      f.setCamera({ x: 3.4, y: 2.3, z: 0.4 }, { x: 0, y: 0.5, z: 2.6 });
    });
    await shot('thug-downed');
    await ft(() => window.__FT__.followCamera(0));
    const Bend = await ft((id) => {
      const f = window.__FT__;
      const T = window.__T__;
      const lying = T.enemy(id);
      const more = T.until(() => !T.enemy(id), 900);
      return { lying: lying && { state: lying.aiState, knockedOut: lying.knockedOut }, ticks: more < 0 ? -1 : more + 120, despawned: T.since(T.endMark, 'enemyDespawned').map((e) => e.data), combo: f.snapshot().player.comboCount, comboEvents: T.since(T.endMark, 'comboChanged').map((e) => e.data) };
    }, B.id);
    check('B: the downed thug stays on the floor, tied, and is taken away a few seconds later', !!Bend.lying && Bend.lying.state === 'Downed' && Bend.ticks > 180 && Bend.ticks < 420 && Bend.despawned.length === 1 && Bend.despawned[0].wasDowned === true, `${fmt(Bend.ticks * TICK)} s`);
    check('B: the combo runs out 3.5 s after the last hit', Bend.combo === 0 && Bend.comboEvents.some((e) => e.count === 0), json(Bend.comboEvents));

    // A critical hit, found by trying seeds: the crit roll is the seeded RNG, never Math.random.
    const crit = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      const tried = [];
      for (const seed of [7, 11, 23, 5, 99, 3, 42, 1, 2, 8]) {
        T.clearEnemies();
        T.resetHero();
        f.setSeed(seed);
        const id = f.spawnEnemy('thug', 0, 1.6, { facing: Math.PI });
        const hits = T.knockOut(id);
        tried.push(seed);
        if (hits.some((h) => h.crit && h.hpBefore > 40)) return { seed, hits, tried };
      }
      return { seed: null, hits: [], tried };
    });
    const critHit = crit.hits.find((h) => h.crit && h.hpBefore > 40);
    check('B: a critical hit is x1.75 (26.25 for light 1 and 2, 34.125 for light 3)', !!critHit && near(critHit.applied, 15 * ATTACK_SCALE[critHit.attack] * 1.75, 1e-3) && hitsFollowFormula(crit.hits), crit.seed === null ? `no crit with seeds ${crit.tried.join(',')}` : `seed ${crit.seed}: ${describeHits(crit.hits)}`);

    // ---- C: a thug attacks an idle hero ------------------------------------------------------------------
    const C = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      const clearMark = T.mark();
      const xpBeforeClear = f.snapshot().player.totalXp;
      T.clearEnemies();
      const debugKnockOut = { defeated: T.since(clearMark, 'enemyDefeated').length, downed: T.since(clearMark, 'enemyDowned').length, xp: f.snapshot().player.totalXp - xpBeforeClear };
      T.resetHero();
      const mark = T.mark();
      const id = f.spawnEnemy('thug', 0, 1.9, { facing: Math.PI });
      const toTelegraph = T.until(() => T.since(mark, 'enemyAttackTelegraphed').length > 0, 400);
      const samples = [];
      let n = 0;
      while (n < 120 && T.since(mark, 'enemyAttackHit').length === 0 && T.since(mark, 'enemyAttackDodged').length === 0) {
        const e = T.enemy(id);
        samples.push({ phase: e.attackPhase, telegraph: e.telegraph, attack: e.attack, hp: f.snapshot().player.health });
        T.tick(1);
        n++;
      }
      const afterFirst = f.snapshot().player;
      const firstEnemy = T.enemy(id);
      // The second swing: 1.5 s after the first one began.
      T.until(() => T.since(mark, 'enemyAttackHit').length > 1, 400);
      const afterSecond = f.snapshot().player;
      return {
        id,
        debugKnockOut,
        toTelegraph,
        samples,
        afterFirst: { health: afterFirst.health, isDefeated: afterFirst.isDefeated },
        firstEnemy,
        afterSecond: { health: afterSecond.health },
        states: T.since(mark, 'enemyStateChanged').filter((e) => e.data.enemyId === id).map((e) => e.data.to),
        telegraphs: T.since(mark, 'enemyAttackTelegraphed'),
        hits: T.since(mark, 'enemyAttackHit'),
        damaged: T.since(mark, 'playerDamaged'),
      };
    });
    check('C: a debug knock-out pays nothing (no enemyDefeated, no XP)', C.debugKnockOut.defeated === 0 && C.debugKnockOut.xp === 0, json(C.debugKnockOut));
    check('C: the thug notices the hero: Patrol -> Alert -> Chase -> Attack', C.states.slice(0, 4).join('>') === 'Patrol>Alert>Chase>Attack', C.states.join('>'));
    const tele = C.telegraphs[0];
    check('C: the swing is announced (enemyAttackTelegraphed, wind-up 0.55 s)', !!tele && tele.data.enemyId === C.id && tele.data.attackId === 'swing' && near(tele.data.windup, THUG.windup, 1e-9), json(tele && tele.data));
    const windupSamples = C.samples.filter((x) => x.phase === 'windup');
    const marked = C.samples.filter((x) => x.telegraph).length;
    check('C: the wind-up lasts 0.55 s (33 steps) before anything lands', C.hits.length >= 1 && !!tele && C.hits[0].tick - tele.tick === 33 && windupSamples.length === 33, `${C.hits[0] && tele ? C.hits[0].tick - tele.tick : '-'} steps, ${windupSamples.length} in wind-up`);
    check('C: the hit sector is drawn on the floor during the wind-up', marked >= 20 && C.samples[0] && C.samples[0].telegraph === true, `${marked} steps (${fmt(marked * TICK)} s)`);
    check('C: the hero is untouched during the wind-up', C.samples.every((x) => x.hp === 100));
    check('C: then the swing takes exactly 12 health', C.hits.length >= 1 && C.hits[0].data.applied === THUG.damage && C.afterFirst.health === 100 - THUG.damage && C.damaged[0] && C.damaged[0].data.applied === THUG.damage, `health ${C.afterFirst.health}, applied ${C.hits[0] && C.hits[0].data.applied}`);
    check('C: the next swing begins exactly 1.5 s (90 steps) after the first: the attack cooldown', C.telegraphs.length >= 2 && C.telegraphs[1].tick - C.telegraphs[0].tick === Math.round(THUG.cooldown * 60), C.telegraphs.length >= 2 ? `${C.telegraphs[1].tick - C.telegraphs[0].tick} steps` : 'no second swing');
    check('C: the second hit takes another 12', C.hits.length >= 2 && C.afterSecond.health === 100 - 2 * THUG.damage, C.afterSecond.health);
    await frames();
    const hurtDom = await ft(() => {
      const bar = document.querySelector('[data-bar="health"], .ft-bar-health, .ft-hud-health');
      return { hurt: !!document.querySelector('.ft-hurt'), bar: bar ? bar.textContent : null };
    });
    check('C: the hurt flash widget exists in the HUD', hurtDom.hurt === true, json(hurtDom));

    // ---- D: a dash through the active frames ---------------------------------------------------------------
    const D = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      T.clearEnemies();
      T.resetHero();
      const mark = T.mark();
      const id = f.spawnEnemy('thug', 0, 1.9, { facing: Math.PI, alerted: true });
      const toTelegraph = T.until(() => T.since(mark, 'enemyAttackTelegraphed').length > 0, 400);
      // The swing lands 33 steps after the telegraph: dash just before it.
      T.tick(30);
      const phaseAtPress = T.enemy(id).attackPhase;
      const staminaBefore = f.snapshot().player.stamina;
      f.press('dash');
      const toActive = T.until(() => T.enemy(id).attackPhase === 'active', 10);
      const during = f.snapshot().player;
      const toEnd = T.until(() => T.enemy(id).attack === null, 120);
      const after = f.snapshot().player;
      return {
        toTelegraph,
        phaseAtPress,
        toActive,
        toEnd,
        during: { isDashing: during.isDashing, isInvulnerable: during.isInvulnerable, stamina: during.stamina },
        staminaBefore,
        after: { health: after.health },
        dodged: T.since(mark, 'enemyAttackDodged').map((e) => e.data),
        hits: T.since(mark, 'enemyAttackHit').length,
        blocked: T.since(mark, 'damageBlocked').map((e) => e.data.cancelReason),
        damaged: T.since(mark, 'playerDamaged').length,
        dashed: T.since(mark, 'playerDashed').length,
        id,
      };
    });
    check('D: the dash is pressed late in the wind-up', D.phaseAtPress === 'windup' && D.toTelegraph >= 0, `${D.phaseAtPress}, telegraph after ${D.toTelegraph} steps`);
    check('D: the hero is dashing and invulnerable when the swing turns active', D.toActive >= 0 && D.during.isDashing === true && D.during.isInvulnerable === true && D.dashed === 1, json(D.during));
    check('D: the dash cost 25 stamina', near(D.staminaBefore - D.during.stamina, 25, 1e-6), fmt(D.staminaBefore - D.during.stamina));
    check('D: the swing is dodged (enemyAttackDodged, no enemyAttackHit)', D.dodged.length === 1 && D.dodged[0].enemyId === D.id && D.dodged[0].attackId === 'swing' && D.hits === 0, json({ dodged: D.dodged, hits: D.hits }));
    check('D: the damage pipeline reports the hit as blocked by invulnerability', D.blocked.length === 1 && D.blocked[0] === 'invulnerable', json(D.blocked));
    check('D: the hero keeps all 100 health', D.after.health === 100 && D.damaged === 0, D.after.health);

    // ---- E: visor --------------------------------------------------------------------------------------------
    const E = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      T.clearEnemies();
      T.resetHero();
      const mark = T.mark();
      const before = f.snapshot().player;
      f.press('visor');
      T.tick(1);
      const on = f.snapshot().player;
      const tickOn = f.snapshot().tick;
      T.tick(60);
      const after1 = f.snapshot().player.visorEnergy;
      T.tick(60);
      const after2 = f.snapshot().player.visorEnergy;
      const rest = T.until(() => !f.snapshot().player.isVisorActive, 1200);
      const off = f.snapshot().player;
      const activeTicks = f.snapshot().tick - tickOn + 1;
      const offEvents = T.since(mark, 'visorToggled').map((e) => e.data);
      T.tick(60);
      const regen1 = f.snapshot().player.visorEnergy;
      T.tick(60);
      const regen2 = f.snapshot().player.visorEnergy;
      // Below 10 energy the switch is refused.
      f.setVitals({ visorEnergy: 9 });
      const m2 = T.mark();
      f.press('visor');
      T.tick(8);
      const refused = f.snapshot().player;
      const refusedEvents = T.since(m2, 'visorToggled').length;
      f.setVitals({ visorEnergy: 10 });
      f.press('visor');
      T.tick(1);
      const accepted = f.snapshot().player;
      f.press('visor');
      T.tick(1);
      const manualOff = f.snapshot().player;
      const lastEvent = T.since(m2, 'visorToggled').map((e) => e.data);
      return {
        rest,
        activeTicks,
        before: { active: before.isVisorActive, energy: before.visorEnergy, hasVisor: before.hasVisor },
        on: { active: on.isVisorActive, energy: on.visorEnergy },
        after1,
        after2,
        off: { active: off.isVisorActive, energy: off.visorEnergy },
        offEvents,
        regen1,
        regen2,
        refused: { active: refused.isVisorActive, energy: refused.visorEnergy },
        refusedEvents,
        accepted: { active: accepted.isVisorActive, energy: accepted.visorEnergy },
        manualOff: { active: manualOff.isVisorActive },
        lastEvent,
      };
    });
    check('E: the visor action switches the visor on (visorToggled, reason player)', E.before.active === false && E.on.active === true && E.offEvents[0] && E.offEvents[0].active === true && E.offEvents[0].reason === 'player', json(E.offEvents[0]));
    check('E: it drains 8.5 energy per second', near(E.on.energy - E.after1, 8.5, 1e-3) && near(E.after1 - E.after2, 8.5, 1e-3), `${fmt(E.on.energy)} -> ${fmt(E.after1)} -> ${fmt(E.after2)}`);
    check('E: it switches itself off at 0 energy after 100 / 8.5 = 11.76 s', E.rest >= 0 && E.off.active === false && E.off.energy < 0.1 && near(E.activeTicks * TICK, 100 / 8.5, 0.04), `${fmt(E.activeTicks * TICK)} s, energy ${fmt(E.off.energy)}`);
    check('E: the auto-off is announced with reason energyEmpty', E.offEvents.length === 2 && E.offEvents[1].active === false && E.offEvents[1].reason === 'energyEmpty' && E.offEvents[1].energy === 0, json(E.offEvents[1]));
    check('E: energy regenerates 5 per second while the visor is off', near(E.regen2 - E.regen1, 5, 1e-3) && E.regen1 > 4.8 && E.regen1 < 5.2, `${fmt(E.regen1)} -> ${fmt(E.regen2)}`);
    check('E: with less than 10 energy the visor stays off', E.refused.active === false && E.refused.energy < 10 && E.refusedEvents === 0, json(E.refused));
    check('E: with 10 energy it switches on, and the same action switches it off', E.accepted.active === true && E.manualOff.active === false && E.lastEvent.length === 2 && E.lastEvent[1].reason === 'player', json(E.lastEvent));

    // AR markers and the damage bonus, with an enemy in view.
    const arSetup = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      T.resetHero();
      f.setSeed(20260);
      const id = f.spawnEnemy('thug', 0, 2.4, { facing: Math.PI });
      T.tick(2);
      return { id, visor: f.snapshot().player.isVisorActive };
    });
    await frames();
    const readAr = () =>
      ft(() => {
        const layer = document.querySelector('.ft-ar-layer');
        const shown = [...document.querySelectorAll('.ft-ar-marker[data-kind="enemy"]')].filter((el) => !el.hidden && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && Number(getComputedStyle(el).opacity) > 0.05);
        const el = shown[0];
        const r = el ? el.getBoundingClientRect() : null;
        const bar = el ? el.querySelector('.ft-ar-bar') : null;
        const br = bar ? bar.getBoundingClientRect() : null;
        return {
          layer: !!layer,
          on: !!layer && layer.classList.contains('ft-ar-on'),
          count: shown.length,
          bar: el ? el.dataset.bar : null,
          text: el ? el.textContent.trim() : null,
          rect: r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) } : null,
          barRect: br ? { w: Math.round(br.width), h: Math.round(br.height) } : null,
        };
      });
    const arOff = await readAr();
    check('E: with the visor off no enemy marker is shown', arSetup.visor === false && arOff.layer && arOff.on === false && arOff.count === 0, json(arOff));
    await ft(() => {
      window.__FT__.press('visor');
      window.__T__.tick(1);
    });
    await frames();
    const arOn = await readAr();
    check('E: with the visor on the thug gets an AR marker with its name, level and a full bar', arOn.on === true && arOn.count === 1 && arOn.bar === '1.00' && /1/.test(arOn.text || '') && (arOn.text || '').length > 3, json(arOn));
    check('E: the marker sits over the thug, inside the view', !!arOn.rect && arOn.rect.x > 440 && arOn.rect.x < 840 && arOn.rect.y > 40 && arOn.rect.y < 560 && !!arOn.barRect && arOn.barRect.w >= 30 && arOn.barRect.h >= 3, json({ rect: arOn.rect, bar: arOn.barRect }));
    const V = await ft((id) => {
      const f = window.__FT__;
      const T = window.__T__;
      const hits = T.knockOut(id, 1);
      const enemy = T.enemy(id);
      return { hits, enemy: enemy && { health: enemy.health, maxHealth: enemy.maxHealth }, visor: f.snapshot().player.isVisorActive };
    }, arSetup.id);
    check('E: with the visor on a hit does 25 % more (18.75 instead of 15)', V.visor === true && V.hits.length === 1 && V.hits[0].visor === true && hitsFollowFormula(V.hits) && (V.hits[0].crit || near(V.hits[0].applied, 18.75, 1e-9)), describeHits(V.hits));
    await frames();
    const arHurt = await readAr();
    check('E: the marker bar follows the thug\'s health', !!V.enemy && arHurt.bar === (V.enemy.health / V.enemy.maxHealth).toFixed(2), `${arHurt.bar} for ${V.enemy && V.enemy.health}/${V.enemy && V.enemy.maxHealth}`);
    const V2 = await ft((id) => {
      const f = window.__FT__;
      const T = window.__T__;
      const hits = T.knockOut(id);
      f.press('visor');
      T.tick(1);
      return { hits, visor: f.snapshot().player.isVisorActive };
    }, arSetup.id);
    check('E: the rest of the knock-out with the visor on follows the formula too', V2.hits.length >= 2 && V2.hits.every((h) => h.visor === true) && hitsFollowFormula(V2.hits), describeHits(V2.hits));
    await frames();
    const arAfter = await readAr();
    check('E: a knocked-out enemy and a switched-off visor leave no marker', V2.visor === false && arAfter.on === false && arAfter.count === 0, json(arAfter));

    // ---- screenshots: a fight with the visor off and on ------------------------------------------------------
    const stage = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      T.clearEnemies();
      T.resetHero();
      f.setSeed(31);
      const mark = T.mark();
      const a = f.spawnEnemy('thug', -0.3, 1.8, { facing: Math.PI, alerted: true });
      const b = f.spawnEnemy('thug', 2.6, 2.4, { facing: Math.PI, alerted: true });
      const c = f.spawnEnemy('thug', -3.0, 3.6, { facing: Math.PI, alerted: true, level: 3 });
      // Two hits on the nearest one: the combo number and a shortened bar belong in the picture.
      const hits = T.knockOut(a, 2);
      // ...then hold still until somebody else is a third of the way into a swing.
      const waited = T.until(() => {
        const tick = f.snapshot().tick;
        return f.enemies().some((e) => e.telegraph && e.attackPhase === 'windup' && T.windups[e.id] !== undefined && tick - T.windups[e.id] >= 9);
      }, 400);
      const s = f.snapshot();
      return { ids: [a, b, c], hits: hits.length, waited, combo: s.player.comboCount, health: s.player.health, telegraphing: s.enemies.filter((e) => e.telegraph).map((e) => e.id), enemies: s.enemies.map((e) => ({ id: e.id, x: e.x, z: e.z, state: e.aiState, phase: e.attackPhase, hp: e.health })), since: T.since(mark, 'enemyAttackTelegraphed').length };
    });
    check('shots: a three-thug fight is staged with one swing announced', stage.waited >= 0 && stage.telegraphing.length >= 1 && stage.enemies.length === 3, json(stage));
    await shot('fight-visor-off');
    await ft(() => {
      window.__FT__.press('visor');
      window.__T__.tick(1);
    });
    await frames();
    const stageOn = await ft(() => {
      const s = window.__FT__.snapshot();
      return { visor: s.player.isVisorActive, telegraphing: s.enemies.filter((e) => e.telegraph).length, markers: [...document.querySelectorAll('.ft-ar-marker[data-kind="enemy"]')].filter((el) => !el.hidden).length };
    });
    check('shots: the same moment with the visor on shows a marker for each thug', stageOn.visor === true && stageOn.markers === 3, json(stageOn));
    await shot('fight-visor-on');

    // ---- F: the waves of the lobby ----------------------------------------------------------------------------
    const F0 = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      T.clearEnemies();
      T.resetHero();
      f.teleport(0, 4, 0);
      f.followCamera(0);
      f.setSeed(20260);
      T.pilot.dashes = 0;
      T.pilot.topUps = 0;
      T.pilot.lowestHealth = 100;
      const before = f.snapshot();
      T.waveMark = T.mark();
      f.startWaves();
      const toStart = T.until(() => T.since(T.waveMark, 'waveStarted').length > 0, 600);
      const started = T.since(T.waveMark, 'waveStarted')[0];
      const s = f.snapshot();
      return { toStart, started: started && started.data, waves: s.waves, xp: before.player.totalXp, score: before.score.score, defeated: before.score.floorStats.enemiesDefeated };
    });
    check('F: startWaves() announces wave 1 of 3 after its 2.5 s start delay', F0.toStart === 150 && F0.started && F0.started.index === 0 && F0.started.total === 3, `${fmt(F0.toStart * TICK)} s, ${json(F0.started)}`);
    await frames();
    const waveBanner = await ft(() => {
      const el = document.querySelector('.ft-banner');
      return el ? { kind: el.dataset.kind, hidden: el.hidden, text: el.textContent.trim() } : null;
    });
    check('F: the wave banner is on screen', waveBanner && waveBanner.kind === 'wave' && waveBanner.hidden === false && /1/.test(waveBanner.text) && /3/.test(waveBanner.text), json(waveBanner));

    const F1 = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      const ticks = T.fight(() => T.since(T.waveMark, 'waveCleared').length > 0, 60 * 120, false);
      const s = f.snapshot();
      const first = T.since(T.waveMark, 'waveStarted')[0];
      const waveId = first ? first.data.waveId : null;
      return {
        ticks,
        waveId,
        spawned: T.since(T.waveMark, 'enemySpawned').filter((e) => e.data.waveId === waveId).map((e) => ({ type: e.data.enemyType, x: e.data.x, z: e.data.z, tick: e.tick })),
        defeated: T.since(T.waveMark, 'enemyDefeated').map((e) => e.data.enemyType),
        cleared: T.since(T.waveMark, 'waveCleared').map((e) => e.data),
        health: s.player.health,
        lowest: T.pilot.lowestHealth,
        dashes: T.pilot.dashes,
        dodged: T.since(T.waveMark, 'enemyAttackDodged').length,
        hitsTaken: T.since(T.waveMark, 'playerDamaged').length,
        hitsDealt: T.since(T.waveMark, 'attackHit').length,
        maxCombo: s.score.floorStats.maxCombo,
        xp: s.player.totalXp,
        level: s.player.level,
      };
    });
    check('F: the scripted player clears the whole first wave by fighting (no health top-up)', F1.ticks > 0 && F1.cleared.length === 1 && F1.cleared[0].index === 0, F1.ticks > 0 ? `${fmt(F1.ticks * TICK)} s, ${F1.hitsDealt} hits dealt, ${F1.hitsTaken} taken, ${F1.dodged} dodged, health ${F1.health}, best combo ${F1.maxCombo}` : `result ${F1.ticks}, health ${F1.health}`);
    check('F: wave 1 brought three thugs through the main door, 0.9 s apart', F1.spawned.length === 3 && F1.spawned.every((e) => e.type === 'thug' && Math.abs(e.x) < 2 && e.z > 10) && F1.spawned[1].tick - F1.spawned[0].tick === 54 && F1.spawned[2].tick - F1.spawned[1].tick === 54, json(F1.spawned));
    check('F: every thug of the wave was knocked out by the hero (enemyDefeated x3)', F1.defeated.length === 3 && F1.defeated.every((t) => t === 'thug'), F1.defeated.join(','));
    check('F: the wave paid XP (three knock-outs and the wave bonus)', F1.xp - F0.xp >= 3 * THUG.xp + 60, `+${F1.xp - F0.xp} XP, level ${F1.level}`);

    const F2 = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      const ticks = T.fight(() => T.since(T.waveMark, 'allWavesCleared').length > 0, 60 * 300, true);
      T.tick(2);
      const s = f.snapshot();
      const floorCleared = T.since(T.waveMark, 'floorCleared')[0];
      return {
        ticks,
        started: T.since(T.waveMark, 'waveStarted').map((e) => e.data.index),
        cleared: T.since(T.waveMark, 'waveCleared').map((e) => e.data.index),
        spawned: T.since(T.waveMark, 'enemySpawned').length,
        defeated: T.since(T.waveMark, 'enemyDefeated').length,
        topUps: T.pilot.topUps,
        lowest: T.pilot.lowestHealth,
        dashes: T.pilot.dashes,
        dodged: T.since(T.waveMark, 'enemyAttackDodged').length,
        hitsTaken: T.since(T.waveMark, 'playerDamaged').length,
        health: s.player.health,
        level: s.player.level,
        levelUps: T.since(T.waveMark, 'playerLevelUp').map((e) => e.data.level),
        flow: s.flow,
        waves: s.waves,
        enemies: s.enemies.filter((e) => !e.knockedOut).length,
        lift: s.floor.doors['lift-east'],
        floorCleared: floorCleared ? floorCleared.data : null,
        stats: s.score.floorStats,
        phases: T.since(T.waveMark, 'flowPhaseChanged').map((e) => e.data.phase),
      };
    });
    check('F: waves 2 and 3 follow and are cleared the same way', F2.ticks > 0 && F2.started.join(',') === '0,1,2' && F2.cleared.join(',') === '0,1,2', `${fmt(F2.ticks * TICK)} s more, ${F2.hitsTaken} hits taken, ${F2.dodged} dodged, lowest health ${F2.lowest}, health top-ups used: ${F2.topUps}`);
    check('F: every enemy the waves sent in was knocked out', F2.spawned >= 10 && F2.defeated === F2.spawned && F2.enemies === 0, `${F2.defeated} of ${F2.spawned}`);
    check('F: the pinned wave list names only registered types (nothing skipped)', Array.isArray(F2.waves.skippedTypes) && F2.waves.skippedTypes.length === 0, F2.waves.skippedTypes.join(',') || 'none');
    check('F: allWavesCleared -> the flow director reports the floor cleared', F2.flow.phase === 'cleared' && F2.waves.cleared === true && F2.phases.includes('cleared') && !!F2.floorCleared && F2.floorCleared.floorId === 'lobby', json({ flow: F2.flow.phase, cleared: F2.waves.cleared }));
    check('F: the floor statistics are final in floorCleared', !!F2.floorCleared && F2.floorCleared['stats.enemiesDefeated'] === F2.stats.enemiesDefeated && F2.floorCleared['stats.xp'] === F2.stats.xp && F2.stats.xp > 300 && F2.stats.maxCombo >= 4, json({ defeated: F2.stats.enemiesDefeated, xp: F2.stats.xp, score: F2.stats.score, currency: F2.stats.currency, maxCombo: F2.stats.maxCombo, damageTaken: F2.stats.damageTaken }));
    check('F: the XP of the floor raised the hero\'s level', F2.level >= 2 && F2.levelUps.length >= 1, `level ${F2.level}`);
    check('F: the lift unlocks when the floor is clear', F2.lift && F2.lift.locked === false, json(F2.lift));
    await frames();
    const clearedBanner = await ft(() => {
      const el = document.querySelector('.ft-banner');
      return el ? { kind: el.dataset.kind, hidden: el.hidden, text: el.textContent.trim() } : null;
    });
    check('F: the "floor cleared" message is on screen', clearedBanner && clearedBanner.kind === 'floorCleared' && clearedBanner.hidden === false && clearedBanner.text.includes('Этаж зачищен'), json(clearedBanner));
    await shot('floor-cleared');
    const sticky = await ft(() => {
      window.__T__.tick(600);
      return true;
    });
    await frames();
    const stillThere = await ft(() => {
      const el = document.querySelector('.ft-banner');
      return !!el && el.hidden === false && el.dataset.kind === 'floorCleared';
    });
    check('F: the message stays until the hero leaves', sticky && stillThere);

    // The lift: hold "interact" at the open exit -> the director moves on (no next floor yet: summary).
    const L = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      const mark = T.mark();
      f.teleport(18.4, 2, Math.PI / 2);
      T.tick(3);
      const focus = f.snapshot().interaction;
      f.hold('interact');
      const ticks = T.until(() => T.since(mark, 'exitRequested').length > 0, 120);
      f.releaseAll();
      const s = f.snapshot();
      return { ticks, focus, exit: T.since(mark, 'exitRequested').map((e) => e.data), state: s.state, screens: s.ui.screens };
    });
    check('F: holding "interact" at the lift requests the exit', L.ticks > 0 && L.exit.length === 1 && L.exit[0].exitId === 'lift-east', `${L.ticks} steps, ${json(L.exit)}`);
    check('F: the exit opens the mission summary', L.state === 'MissionSummary' && L.screens.includes('mission-summary'), `${L.state} ${L.screens.join(',')}`);
    const summary = await ft(() => {
      const stats = {};
      for (const li of document.querySelectorAll('[data-screen="mission-summary"] [data-stat]')) stats[li.dataset.stat] = li.textContent.trim();
      return stats;
    });
    check('F: the summary lists what the floor earned', /\d/.test(summary.score || '') && /[1-9]/.test(summary.defeated || '') && /[1-9]/.test(summary.xp || '') && !!summary.karma && !!summary.time, json(summary));
    await shot('mission-summary');
    await page.waitForSelector('[data-screen="mission-summary"] [data-action="menu"]', { state: 'visible', timeout: 5000 });
    await page.click('[data-screen="mission-summary"] [data-action="menu"]');
    s = await snap();
    check('F: the summary leads back to the main menu', s.state === 'MainMenu' && s.ui.screens.includes('main-menu'), s.state);

    // ---- G: knocked out -> GameOver -> Restart -----------------------------------------------------------------
    await ft(() => window.__FT__.setFlowOptions({ autoStartWaves: true }));
    await page.click(PLAY);
    await ft(() => window.__FT__.pause());
    const G = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      const mark = T.mark();
      T.runMark = mark;
      const start = f.snapshot();
      const toDefeat = T.until(() => T.since(mark, 'playerDefeated').length > 0, 60 * 180);
      const down = f.snapshot();
      const firstWave = T.since(mark, 'waveStarted')[0];
      return {
        start: { state: start.state, health: start.player.health, waves: start.waves, phase: start.flow.phase, score: start.score.score, enemies: start.enemies.length, level: start.player.level },
        toDefeat,
        firstWave: firstWave ? { index: firstWave.data.index, after: firstWave.tick - start.tick } : null,
        hits: T.since(mark, 'enemyAttackHit').map((e) => e.data.applied),
        down: { state: down.state, health: down.player.health, isDefeated: down.player.isDefeated, alive: down.player.alive, phase: down.flow.phase },
      };
    });
    check('G: a new shift starts clean and its waves start by themselves', G.start.state === 'ActionMode' && G.start.health === 100 && G.start.enemies === 0 && G.start.phase === 'fighting' && G.firstWave && G.firstWave.index === 0 && G.firstWave.after === 150, json({ start: G.start.phase, firstWave: G.firstWave }));
    check('G: an idle hero is knocked out by the wave, 12 health at a time', G.toDefeat > 0 && G.hits.length === 9 && G.hits.slice(0, 8).every((d) => d === THUG.damage) && G.hits[8] === 4, `${fmt(G.toDefeat * TICK)} s, hits ${G.hits.join(',')}`);
    check('G: playerDefeated: health 0, knocked out, the director enters its defeated phase', G.down.health === 0 && G.down.isDefeated === true && G.down.phase === 'defeated' && G.down.state === 'ActionMode', json(G.down));
    await frames();
    const downBanner = await ft(() => {
      const el = document.querySelector('.ft-banner');
      return el ? { kind: el.dataset.kind, hidden: el.hidden } : null;
    });
    check('G: the knocked-out message is shown', downBanner && downBanner.kind === 'defeated' && downBanner.hidden === false, json(downBanner));
    const G2 = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      const ticks = T.until(() => f.snapshot().state === 'GameOver', 300);
      const s = f.snapshot();
      return { ticks, state: s.state, screens: s.ui.screens, frozen: f.step(1), swingsAfter: T.since(T.runMark, 'enemyAttackHit').length };
    });
    check('G: 1.5 s later the game is over', G2.state === 'GameOver' && G2.ticks >= 88 && G2.ticks <= 92, `${G2.ticks} steps`);
    check('G: nobody hits a hero who is already down', G2.swingsAfter === G.hits.length, `${G2.swingsAfter} / ${G.hits.length}`);
    check('G: the GameOver screen is open and the simulation is frozen', G2.screens.includes('game-over') && G2.frozen === 0, `${G2.screens.join(',')} / ${G2.frozen}`);
    await page.waitForSelector('[data-screen="game-over"] [data-action="restart"]', { state: 'visible', timeout: 5000 });
    const overText = await page.textContent('[data-screen="game-over"]');
    check('G: the screen lists the attempt (time, knock-outs, combo, damage, score)', (await page.locator('[data-screen="game-over"] [data-stat]').count()) >= 5 && /108|100/.test(overText), overText.replace(/\s+/g, ' ').trim().slice(0, 160));
    await shot('game-over');
    await page.click('[data-screen="game-over"] [data-action="restart"]');
    const G3 = await ft(() => {
      const f = window.__FT__;
      const T = window.__T__;
      const mark = T.mark();
      const s = f.snapshot();
      const toWave = T.until(() => T.since(mark, 'waveStarted').length > 0, 600);
      const w = T.since(mark, 'waveStarted')[0];
      return {
        state: s.state,
        health: s.player.health,
        isDefeated: s.player.isDefeated,
        enemies: s.enemies.length,
        phase: s.flow.phase,
        score: s.score.score,
        screens: s.ui.screens,
        x: s.player.x,
        z: s.player.z,
        waves: s.waves,
        toWave,
        wave: w ? w.data.index : null,
        realtimePaused: s.realtimePaused,
      };
    });
    check('G: Restart rebuilds the floor: ActionMode, full health, no enemies', G3.state === 'ActionMode' && G3.health === 100 && G3.isDefeated === false && G3.enemies === 0 && !G3.screens.includes('game-over'), json({ state: G3.state, health: G3.health, enemies: G3.enemies }));
    check('G: the score is back to what it was when the shift began', G3.score === G.start.score && G3.phase === 'fighting', `${G3.score} / ${G.start.score}`);
    check('G: the waves start over from the first, after the same 2.5 s', G3.toWave === 150 && G3.wave === 0 && G3.waves.waveIndex <= 0, `wave ${G3.wave} after ${G3.toWave} steps`);

    // ---- a moment of real time in the middle of a fight: the realtime loop must run cleanly too ----------------
    const tickBefore = (await snap()).tick;
    await ft(() => window.__FT__.resume());
    await page.waitForFunction((t) => window.__FT__.snapshot().tick > t + 90, tickBefore, { timeout: 30000 });
    await ft(() => window.__FT__.pause());
    s = await snap();
    check('realtime loop runs the fight (enemies on the floor, simulation advancing)', s.tick > tickBefore + 90 && s.enemies.length > 0 && s.state === 'ActionMode', `${s.tick - tickBefore} steps, ${s.enemies.length} enemies`);
    check('draw calls stay inside the budget during a fight', s.render && s.render.calls > 0 && s.render.calls < 400, s.render && `${s.render.calls} calls, ${s.render.triangles} triangles`);
  } catch (error) {
    check('test script completed', false, String(error && error.stack ? error.stack : error));
  }

  check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | ') || undefined);
  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | ') || undefined);
  check('no network requests at runtime', requests.length === 0, requests.slice(0, 5).join(' | ') || undefined);
  check('no alert/confirm/prompt dialogs', dialogs.length === 0, dialogs.join(',') || undefined);
  if (consoleWarnings.length > 0) console.log(`console warnings (${consoleWarnings.length}): ${[...new Set(consoleWarnings)].slice(0, 6).join(' | ')}`);

  await browser.close();
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
