import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { actionScore, scaledWaveCount, xpRequiredForLevel } from '../../src/configs/balance';
import type { WaveDefinition } from '../../src/configs/WaveDefinition';
import { NullFlowDirector } from '../../src/core/contracts';
import { Game } from '../../src/core/Game';
import { DEPLOYABLE_TYPE_IDS, ENEMY_TYPE_IDS } from '../../src/core/ids';
import { createRegistries } from '../../src/core/registries';
import { LocalStorageSaveSystem } from '../../src/core/SaveSystem';
import { LevelBuilder } from '../../src/level/LevelBuilder';
import { validateLevel } from '../../src/level/validateLevel';
import type { ExitLift } from '../../src/level/interactables/exit-lift';
import { MaterialLibrary } from '../../src/render/materials';
import { arenaFloor, createFight, memoryStorage, type Fight } from './_fight';

const lobby = createRegistries().floors.require('lobby');

/** Waves of the test arena: caps, door spacing, 'any' rotation, group delays, unknown types. */
const ARENA_WAVES: WaveDefinition[] = [
  { id: 'a-cap', startDelay: 0.5, maxAlive: 2, groups: [{ enemyType: 'thug', count: 5, entry: 'main-door', interval: 0.2 }], reward: { xp: 40, currency: 10 } },
  {
    id: 'a-doors',
    startDelay: 0,
    groups: [
      { enemyType: 'thug', count: 2, entry: 'any', interval: 0.1 },
      { enemyType: 'thug', count: 1, entry: 'staff-door', delay: 1.5 },
      { enemyType: 'ghost', count: 3, entry: 'any' },
    ],
  },
  { id: 'a-nobody', startDelay: 0, groups: [{ enemyType: 'phantom', count: 2, entry: 'any' }] },
];

describe('WaveManager: the lobby from start to floor cleared', () => {
  let f: Fight;
  beforeEach(() => {
    f = createFight({ seed: 31 });
    f.place(0, 0, 0);
    f.ctx.player.controller.setInvulnerable(100000);
    f.clearLog();
  });
  afterEach(() => f.dispose());

  it('knows the floor waves at once, skips unregistered enemy types and waits for start()', () => {
    const ctx = f.ctx;
    const waves = ctx.services.waves;
    const unknown = [...new Set(lobby.waves.flatMap((w) => w.groups.map((g) => g.enemyType)))].filter((t) => !ctx.registries.enemies.has(t));
    expect(waves.skippedTypes).toEqual(unknown);
    expect(waves.waveCount).toBe(lobby.waves.filter((w) => w.groups.some((g) => ctx.registries.enemies.has(g.enemyType))).length);
    expect(waves.waveCount).toBe(3);
    expect(waves.active).toBe(false);
    expect(waves.waveIndex).toBe(-1);
    expect(waves.cleared).toBe(false);
    f.ticks(120);
    expect(f.events('waveStarted')).toHaveLength(0);
    // The exit is locked from the moment the floor is loaded.
    const lift = ctx.level!.getInteractable('lift-east') as ExitLift;
    expect(lift.isLocked).toBe(true);
  });

  it('first wave: after its start delay the group comes through its door, one enemy per interval', () => {
    const ctx = f.ctx;
    const waves = ctx.services.waves;
    const first = lobby.waves[0]!;
    const group = first.groups[0]!;
    waves.start();
    const startTick = ctx.time.tick;
    expect(waves.active).toBe(true);
    expect(waves.waveIndex).toBe(0);
    expect(waves.remaining).toBe(0);
    f.until(() => f.events('waveStarted').length === 1, 600);
    const started = f.last('waveStarted')!;
    expect(started.payload).toEqual({ waveId: 'lobby-scouts', index: 0, total: 3, boss: false });
    // 2.5 s is exactly 150 steps.
    expect(started.tick - startTick).toBe(Math.round(first.startDelay * 60));
    expect(waves.remaining).toBe(group.count);

    f.until(() => f.events('enemySpawned').length === group.count, 600);
    const spawned = f.events('enemySpawned');
    const entry = ctx.level!.getEnemyEntry(group.entry)!;
    for (const s of spawned) {
      expect(s.payload).toMatchObject({ enemyType: 'thug', waveId: 'lobby-scouts', x: entry.outside.x, z: entry.outside.z });
    }
    expect((spawned[1]!.tick - spawned[0]!.tick) / 60).toBeCloseTo(group.interval!, 1);
    expect((spawned[2]!.tick - spawned[1]!.tick) / 60).toBeCloseTo(group.interval!, 1);
    expect(waves.aliveCount).toBe(3);
    expect(waves.remaining).toBe(3);
    // They come for the hero: through the door and straight into the chase.
    f.until(() => ctx.services.enemies.enemies.every((e) => e.aiState === 'Chase' || e.aiState === 'Attack'), 600);
    expect(ctx.services.enemies.enemies.every((e) => e.position.z < entry.z + 0.5)).toBe(true);
  });

  it('wave after wave: cleared -> intermission -> next, then allWavesCleared and the flow turns "cleared"', () => {
    const ctx = f.ctx;
    const waves = ctx.services.waves;
    waves.start();
    let guard = 0;
    while (!waves.cleared && guard++ < 40) {
      f.until(() => waves.aliveCount > 0 && waves.remaining === waves.aliveCount, 900);
      expect(f.events('waveCleared').length).toBe(waves.waveIndex);
      ctx.services.enemies.knockOutAll();
      expect(waves.aliveCount).toBe(0);
      f.ticks(1);
    }
    expect(waves.cleared).toBe(true);
    expect(waves.active).toBe(false);
    expect(waves.remaining).toBe(0);
    expect(f.events('waveStarted').map((e) => e.payload.waveId)).toEqual(['lobby-scouts', 'lobby-main', 'lobby-sweep']);
    expect(f.events('waveCleared').map((e) => e.payload.index)).toEqual([0, 1, 2]);
    expect(f.events('allWavesCleared').map((e) => e.payload)).toEqual([{ floorId: 'lobby' }]);
    // Between waves: at least the wave's own delay and never less than the intermission.
    const started = f.events('waveStarted');
    const clearedAt = f.events('waveCleared');
    expect(started[1]!.tick - clearedAt[0]!.tick).toBe(4 * 60);
    expect(started[2]!.tick - clearedAt[1]!.tick).toBe(5 * 60);
    // The last wave rotates through both doors.
    const sweep = f.events('enemySpawned').filter((e) => e.payload.waveId === 'lobby-sweep');
    expect(new Set(sweep.map((e) => e.payload.x)).size).toBe(2);

    expect(ctx.services.flow.phase).toBe('cleared');
    const floorCleared = f.events('floorCleared');
    expect(floorCleared).toHaveLength(1);
    expect(floorCleared[0]!.payload.floorId).toBe('lobby');
    expect(floorCleared[0]!.payload.stats.time).toBeGreaterThan(10);
    // Wave bonuses: 60 + 120 + 200 XP and 20 + 40 + 70 bonuses at karma 1.
    expect(floorCleared[0]!.payload.stats.xp).toBe(380);
    expect(floorCleared[0]!.payload.stats.currency).toBe(130);
    f.ticks(2);
    expect((ctx.level!.getInteractable('lift-east') as ExitLift).isLocked).toBe(false);
  });
});

describe('WaveManager rules (test arena)', () => {
  let f: Fight;
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    f = createFight({ seed: 32, floors: [arenaFloor(lobby, 'arena', { waves: ARENA_WAVES }), arenaFloor(lobby, 'quiet', { waves: [] })], floorId: 'arena' });
    f.place(0, 0, 0);
    f.ctx.player.controller.setInvulnerable(100000);
    f.clearLog();
  });
  afterEach(() => {
    f.dispose();
    vi.restoreAllMocks();
  });

  it('drops groups of unknown types and waves left empty, and says so once', () => {
    const waves = f.ctx.services.waves;
    expect(f.ctx.level!.id).toBe('arena');
    expect(waves.waveCount).toBe(2);
    expect(waves.skippedTypes).toEqual(['ghost', 'phantom']);
    const warnings = vi.mocked(console.warn).mock.calls.map((c) => String(c[0])).filter((m) => m.includes('[Waves]') && m.includes('arena'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('ghost, phantom');
  });

  it('maxAlive: never more than the cap fight at once; the rest wait outside', () => {
    const ctx = f.ctx;
    const waves = ctx.services.waves;
    waves.start();
    f.until(() => f.events('waveStarted').length === 1, 120);
    expect(waves.remaining).toBe(5);
    let maxAlive = 0;
    for (let i = 0; i < 180; i++) {
      f.ticks(1);
      maxAlive = Math.max(maxAlive, ctx.services.enemies.aliveCount);
    }
    expect(maxAlive).toBe(2);
    expect(f.events('enemySpawned')).toHaveLength(2);
    expect(waves.aliveCount).toBe(2);
    expect(waves.remaining).toBe(5);
    // One down: the next one comes in; an enemy removed while fighting counts as gone too.
    ctx.services.enemies.enemies[0]!.knockOut();
    expect(waves.remaining).toBe(4);
    f.ticks(40);
    expect(f.events('enemySpawned')).toHaveLength(3);
    ctx.services.enemies.enemies.find((e) => e.alive)!.despawn();
    expect(waves.remaining).toBe(3);
    f.ticks(40);
    expect(f.events('enemySpawned')).toHaveLength(4);
    expect(ctx.services.enemies.aliveCount).toBe(2);
    // Two enemies never pop out of the same door closer together than the door spacing.
    const ticks = f.events('enemySpawned').map((e) => e.tick);
    expect((ticks[1]! - ticks[0]!) / 60).toBeGreaterThanOrEqual(0.44);
  });

  it("'any' rotates through the doors, a group delay holds its group back, the wave ends when all are down", () => {
    const ctx = f.ctx;
    const waves = ctx.services.waves;
    waves.start();
    f.until(() => f.events('waveStarted').length === 1, 120);
    for (let i = 0; i < 5; i++) {
      f.until(() => ctx.services.enemies.aliveCount > 0, 120);
      ctx.services.enemies.knockOutAll();
    }
    f.ticks(1);
    expect(f.events('waveCleared').map((e) => e.payload)).toEqual([{ waveId: 'a-cap', index: 0, total: 2 }]);
    f.clearLog();
    // startDelay 0 between waves still means the intermission.
    const clearedTick = ctx.time.tick;
    f.until(() => f.events('waveStarted').length === 1, 300);
    const started = f.last('waveStarted')!;
    expect((started.tick - clearedTick) / 60).toBeCloseTo(ctx.config.balance.waveIntermission, 1);
    expect(waves.remaining).toBe(3);
    f.until(() => f.events('enemySpawned').length === 3, 300);
    const spawned = f.events('enemySpawned');
    const main = ctx.level!.getEnemyEntry('main-door')!.outside;
    const staff = ctx.level!.getEnemyEntry('staff-door')!.outside;
    expect(spawned.slice(0, 2).map((e) => e.payload.x).sort()).toEqual([main.x, staff.x].sort());
    expect(spawned[2]!.payload.x).toBe(staff.x);
    expect((spawned[2]!.tick - started.tick) / 60).toBeGreaterThanOrEqual(1.5);
    expect(f.events('allWavesCleared')).toHaveLength(0);
    ctx.services.enemies.knockOutAll();
    f.ticks(1);
    expect(f.events('allWavesCleared').map((e) => e.payload)).toEqual([{ floorId: 'arena' }]);
    expect(waves.cleared).toBe(true);
  });

  it('reinforcements join the running wave and must go down too', () => {
    const ctx = f.ctx;
    const waves = ctx.services.waves;
    const extra = [{ enemyType: 'thug', count: 2, entry: 'any', interval: 0.1 }];
    // Not while nothing is running.
    expect(waves.requestReinforcements(extra)).toBe(0);
    waves.start();
    expect(waves.requestReinforcements(extra)).toBe(0);
    f.until(() => f.events('waveStarted').length === 1, 120);
    f.until(() => ctx.services.enemies.aliveCount === 2, 120);
    expect(waves.requestReinforcements([{ enemyType: 'ghost', count: 4, entry: 'any' }])).toBe(0);
    const owners: Array<number | null> = [];
    ctx.events.on('enemySpawned', (e) => owners.push(ctx.services.enemies.getById(e.enemyId)?.ownerId ?? null));
    expect(waves.requestReinforcements(extra, 77)).toBe(2);
    expect(f.last('waveReinforcements')!.payload).toEqual({ waveId: 'a-cap', count: 2, sourceId: 77 });
    expect(waves.remaining).toBe(7);
    let spawnedTotal = 0;
    for (let i = 0; i < 12 && f.events('waveCleared').length === 0; i++) {
      f.until(() => ctx.services.enemies.aliveCount > 0 || f.events('waveCleared').length > 0, 200);
      spawnedTotal = f.events('enemySpawned').length;
      ctx.services.enemies.knockOutAll();
      f.ticks(1);
    }
    expect(spawnedTotal).toBe(7);
    expect(f.events('waveCleared')).toHaveLength(1);
    // The helpers remember who called them.
    expect(owners.filter((o) => o === 77)).toHaveLength(2);
    expect(owners.filter((o) => o === null)).toHaveLength(3);
  });

  it('later days bring bigger groups', () => {
    const ctx = f.ctx;
    ctx.run.day = 3;
    ctx.services.waves.start();
    f.until(() => f.events('waveStarted').length === 1, 120);
    expect(ctx.services.waves.remaining).toBe(scaledWaveCount(5, 3, ctx.config.balance));
    expect(ctx.services.waves.remaining).toBe(8);
  });

  it('reset() forgets the progress; a floor without waves never starts any and keeps its exit open', () => {
    const ctx = f.ctx;
    const waves = ctx.services.waves;
    waves.start();
    f.until(() => ctx.services.enemies.aliveCount === 2, 240);
    waves.reset();
    expect(waves.active).toBe(false);
    expect(waves.waveIndex).toBe(-1);
    expect(waves.remaining).toBe(0);
    expect(waves.waveCount).toBe(2);
    f.ticks(120);
    expect(f.events('enemySpawned')).toHaveLength(2);

    ctx.services.flow.autoStartWaves = true;
    ctx.game.startRun({ floorId: 'quiet' });
    expect(ctx.level!.id).toBe('quiet');
    expect(waves.waveCount).toBe(0);
    expect(waves.active).toBe(false);
    f.ticks(300);
    expect(ctx.services.enemies.enemies).toHaveLength(0);
    expect((ctx.level!.getInteractable('lift-east') as ExitLift).isLocked).toBe(false);
  });
});

describe('ScoreManager: XP, score, karma, currency, floor statistics', () => {
  let f: Fight;
  beforeEach(() => {
    f = createFight({ seed: 33 });
    f.place(0, 0, 0);
    f.clearLog();
  });
  afterEach(() => f.dispose());

  const defeat = (comboCount: number): void => {
    f.ctx.events.emit('enemyDefeated', { enemyType: 'thug', comboCount, isNonLethal: true, enemyId: 0, enemyLevel: 1, position: { x: 0, y: 0, z: 0 }, sourceId: 'test' });
  };

  it('listens to enemyDefeated on the bus: Base x (1 + 0.1 x combo) x karma, for XP and for score', () => {
    const ctx = f.ctx;
    const score = ctx.services.score;
    const thug = ctx.registries.enemies.require('thug');
    expect([thug.xpReward, thug.scoreReward, thug.currencyReward]).toEqual([20, 100, 5]);
    defeat(0);
    expect(ctx.player.stats.totalXp).toBe(20);
    expect(score.score).toBe(100);
    expect(ctx.upgrades.currency).toBe(5);
    defeat(3);
    expect(ctx.player.stats.totalXp).toBe(20 + 26);
    expect(score.score).toBe(100 + 130);
    // The same numbers through the balance module.
    expect(actionScore(20, 3, 1)).toBeCloseTo(26, 9);
    expect(f.events('xpGained').map((e) => [e.payload.amount, e.payload.source])).toEqual([
      [20, 'enemy:thug'],
      [26, 'enemy:thug'],
    ]);
    expect(f.events('scoreChanged').map((e) => e.payload)).toEqual([
      { score: 100, delta: 100, reason: 'enemy:thug' },
      { score: 230, delta: 130, reason: 'enemy:thug' },
    ]);
    expect(f.last('currencyEarned')!.payload).toEqual({ amount: 5, total: 10, reason: 'enemy:thug' });
    expect(score.floorStats).toMatchObject({ enemiesDefeated: 2, xp: 46, score: 230, currency: 10 });
  });

  it('karma: good and bad deeds move it between 1.0 and 3.0 and it multiplies the rewards', () => {
    const ctx = f.ctx;
    const score = ctx.services.score;
    expect(score.karma).toBe(1);
    expect(score.badDeed('smashed-vase')).toBe(1);
    expect(f.events('karmaChanged')).toHaveLength(0);
    expect(score.goodDeed('freed-colleague')).toBeCloseTo(1.1, 9);
    expect(score.goodDeed('careful', 2)).toBeCloseTo(1.3, 9);
    expect(score.badDeed('smashed-vase')).toBeCloseTo(1.15, 9);
    expect(f.events('karmaChanged').map((e) => e.payload.reason)).toEqual(['freed-colleague', 'careful', 'smashed-vase']);
    expect(score.addKarma(10, 'test')).toBe(3);
    expect(ctx.run.karmaMultiplier).toBe(3);
    defeat(5);
    // 20 x 1.5 x 3 and 100 x 1.5 x 3
    expect(ctx.player.stats.totalXp).toBe(90);
    expect(score.score).toBe(450);
    expect(score.addKarma(-10, 'test')).toBe(1);
    expect(score.floorStats).toMatchObject({ goodDeeds: 2, badDeeds: 2 });
  });

  it('XP walks the level curve: 100 x L^1.45 to the next level, one playerLevelUp per level', () => {
    const ctx = f.ctx;
    expect(xpRequiredForLevel(1)).toBe(100);
    expect(xpRequiredForLevel(2)).toBe(Math.floor(100 * 2 ** 1.45));
    for (let i = 0; i < 4; i++) defeat(0);
    expect(ctx.player.stats.level).toBe(1);
    expect(ctx.player.stats.xpIntoLevel).toBe(80);
    defeat(0);
    expect(ctx.player.stats.level).toBe(2);
    expect(f.events('playerLevelUp').map((e) => e.payload)).toEqual([{ level: 2, previousLevel: 1 }]);
    // A big reward can cross several levels at once.
    ctx.services.score.addActionXp(xpRequiredForLevel(2) + xpRequiredForLevel(3), 'test', 0);
    expect(ctx.player.stats.level).toBe(4);
    expect(f.events('playerLevelUp').map((e) => e.payload.level)).toEqual([2, 3, 4]);
    // A higher level hits harder through the damage formula.
    ctx.player.stats.setBase('critChance', 0);
    const bag = f.spawn('thug', 0, 1.5, { level: 30 });
    f.game.scripted.press('attackLight');
    f.until(() => f.events('attackHit').length === 1, 60);
    expect(f.last('attackHit')!.payload.result.applied).toBeCloseTo(15 * (1 + 0.08 * 3), 9);
    expect(bag.health).toBeCloseTo(bag.maxHealth - 18.6, 9);
  });

  it('a real knock-out pays through the events: combat -> enemyDefeated -> score manager', () => {
    const ctx = f.ctx;
    ctx.player.stats.setBase('critChance', 0);
    const thug = f.spawn('thug', 0, 1.5, { facing: Math.PI });
    for (let i = 0; i < 4 && thug.alive; i++) {
      const before = f.events('attackHit').length;
      f.game.scripted.press('attackLight');
      f.until(() => f.events('attackHit').length > before, 90);
    }
    expect(thug.knockedOut).toBe(true);
    // 15 + 15 + 19.5 + 10.5 (capped): four hits, combo 4 at the knock-out.
    expect(f.events('attackHit').map((e) => e.payload.result.applied)).toEqual([15, 15, 19.5, 10.5]);
    expect(f.last('enemyDefeated')!.payload).toMatchObject({ enemyType: 'thug', comboCount: 4, isNonLethal: true });
    expect(ctx.player.stats.totalXp).toBe(Math.round(20 * 1.4));
    expect(ctx.services.score.score).toBe(140);
    expect(ctx.services.score.floorStats).toMatchObject({ enemiesDefeated: 1, maxCombo: 4 });
  });

  it('wave bonus, damage taken, rescues and broken property land in the floor statistics', () => {
    const ctx = f.ctx;
    const score = ctx.services.score;
    ctx.events.emit('waveCleared', { waveId: 'lobby-scouts', index: 0, total: 3 });
    expect(ctx.player.stats.totalXp).toBe(60);
    expect(ctx.upgrades.currency).toBe(20);
    ctx.events.emit('comboChanged', { count: 7, previous: 6, reason: 'hit' });
    ctx.events.emit('comboChanged', { count: 0, previous: 7, reason: 'timeout' });
    ctx.damage.deal({ target: ctx.player, amount: 12, kind: 'melee' });
    ctx.events.emit('hostageRescued', { hostageId: 'teller-1' });
    ctx.events.emit('propertyBroken', { propId: 'vase', value: 300 });
    f.ticks(90);
    const stats = score.floorStats;
    expect(stats).toMatchObject({ floorId: 'lobby', maxCombo: 7, damageTaken: 12, hitsTaken: 1, rescued: 1, propertyBroken: 1, propertyValue: 300, goodDeeds: 1, badDeeds: 1 });
    expect(stats.time).toBeCloseTo(1.5, 1);
    // The rescue: karma +0.1 first, then 150 score and XP at that karma; the vase: karma -0.15 (clamped at 1).
    expect(score.score).toBe(Math.round(150 * 1.1));
    expect(score.karma).toBe(1);
    // A new run on the floor starts a new sheet; score and karma belong to the run.
    ctx.services.flow.restartFloor();
    expect(score.floorStats).toMatchObject({ floorId: 'lobby', maxCombo: 0, damageTaken: 0, rescued: 0, xp: 0 });
    expect(score.floorStats.time).toBe(0);
  });
});

describe('FlowDirector', () => {
  it('Play: ActionMode on the first floor, visor granted, waves started', () => {
    const f = createFight({ seed: 34, start: false, waves: true });
    const ctx = f.ctx;
    expect(ctx.services.flow.phase).toBe('idle');
    expect(ctx.state.current).toBe('MainMenu');
    ctx.services.flow.startShift();
    expect(ctx.state.current).toBe('ActionMode');
    expect(ctx.run.floorId).toBe('lobby');
    expect(ctx.services.flow.phase).toBe('fighting');
    expect(f.last('flowPhaseChanged')!.payload).toEqual({ phase: 'fighting', previous: 'idle' });
    expect(ctx.player.visor.hasVisor).toBe(true);
    expect(ctx.services.waves.active).toBe(true);
    ctx.services.flow.returnToMenu();
    expect(ctx.state.current).toBe('MainMenu');
    expect(ctx.services.flow.phase).toBe('idle');
    expect(ctx.services.waves.active).toBe(false);
    f.dispose();
  });

  it('the debug flags can be switched off: no visor, no waves', () => {
    const f = createFight({ seed: 34, waves: false, visor: false });
    expect(f.ctx.player.visor.hasVisor).toBe(false);
    expect(f.ctx.services.waves.active).toBe(false);
    expect(f.ctx.services.flow.phase).toBe('fighting');
    f.dispose();
  });

  it('a run that starts in the bank routine stays idle until beginFight()', () => {
    const f = createFight({ seed: 34, start: false, waves: true });
    const ctx = f.ctx;
    // startShift() ("Play") starts a shift in the director's startState.
    expect(ctx.services.flow.startState).toBe('ActionMode');
    ctx.services.flow.startState = 'BankRoutine';
    ctx.services.flow.startShift();
    expect(f.last('runStarted')!.payload).toMatchObject({ floorId: 'lobby', newGame: true });
    expect(ctx.state.current).toBe('BankRoutine');
    expect(ctx.services.flow.phase).toBe('idle');
    expect(ctx.services.waves.active).toBe(false);
    expect(ctx.player.visor.hasVisor).toBe(false);
    f.ticks(300);
    expect(f.events('waveStarted')).toHaveLength(0);

    ctx.services.flow.beginFight();
    expect(ctx.state.current).toBe('ActionMode');
    expect(ctx.services.flow.phase).toBe('fighting');
    expect(f.last('flowPhaseChanged')!.payload).toEqual({ phase: 'fighting', previous: 'idle' });
    expect(ctx.services.waves.active).toBe(true);
    expect(ctx.player.visor.hasVisor).toBe(true);
    f.until(() => f.events('waveStarted').length === 1, 300);
    // Calling it again in the middle of the fight changes nothing: the waves are not restarted.
    ctx.services.flow.beginFight();
    f.ticks(5);
    expect(f.events('waveStarted')).toHaveLength(1);
    expect(ctx.services.waves.waveIndex).toBe(0);
    f.dispose();
  });

  it('exit after a cleared floor: summary -> upgrade hub -> the next floor; after the last floor the next day', () => {
    const next = arenaFloor(lobby, 'second-floor', { waves: [] });
    const f = createFight({ seed: 34, floors: [next] });
    const ctx = f.ctx;
    const flow = ctx.services.flow;
    ctx.run.score = 700;
    ctx.events.emit('exitRequested', { exitId: 'lift-east', toFloor: null });
    // The exit always ends the floor on the summary screen; nothing is loaded yet.
    expect(ctx.state.current).toBe('MissionSummary');
    expect(flow.phase).toBe('transition');
    expect(ctx.run.floorId).toBe('lobby');
    expect(f.last('gameStateChanged')!.payload.payload).toMatchObject({
      floorId: 'lobby',
      day: 1,
      totalScore: 700,
      nextFloorId: 'second-floor',
      lastFloorOfDay: false,
      outcome: 'cleared',
    });
    // "Continue" from the menu would resume on the next floor.
    expect(flow.canContinue).toBe(true);
    expect(ctx.save.data.profile).toMatchObject({ day: 1, floorIndex: 1, totalScore: 700 });
    // A second request while the screens are open changes nothing.
    flow.proceed();
    expect(ctx.state.current).toBe('MissionSummary');

    flow.advance();
    expect(ctx.state.current).toBe('UpgradeHub');
    expect(f.last('gameStateChanged')!.payload.payload).toMatchObject({ nextFloorId: 'second-floor' });
    flow.advance();
    expect(ctx.state.current).toBe('ActionMode');
    expect(ctx.run.floorId).toBe('second-floor');
    expect(ctx.run.floorIndex).toBe(1);
    expect(flow.phase).toBe('fighting');
    // The run goes on: the score is kept.
    expect(ctx.run.score).toBe(700);
    // advance() does nothing during play.
    flow.advance();
    expect(ctx.state.current).toBe('ActionMode');

    // The last floor of the day: the summary says so, and the hub leads into day 2 on the first floor.
    flow.proceed();
    expect(ctx.state.current).toBe('MissionSummary');
    expect(f.last('gameStateChanged')!.payload.payload).toMatchObject({ floorId: 'second-floor', nextFloorId: null, lastFloorOfDay: true });
    expect(ctx.save.data.profile).toMatchObject({ day: 2, floorIndex: 0 });
    flow.advance();
    flow.advance();
    expect(f.last('dayStarted')!.payload).toEqual({ day: 2, previous: 1 });
    expect(ctx.run.day).toBe(2);
    expect(ctx.run.floorId).toBe('lobby');
    expect(f.last('runStarted')!.payload).toMatchObject({ floorId: 'lobby', day: 2, newGame: false });
    expect(ctx.run.score).toBe(700);

    // An exit that names its floor leads there.
    flow.proceed('second-floor');
    expect(f.last('gameStateChanged')!.payload.payload).toMatchObject({ nextFloorId: 'second-floor', lastFloorOfDay: false });
    f.dispose();
  });

  it('Continue resumes the saved day, floor, score and karma; Play starts a new run', () => {
    const next = arenaFloor(lobby, 'second-floor', { waves: [] });
    const storage = memoryStorage();
    const f = createFight({ seed: 34, floors: [next], storage });
    const ctx = f.ctx;
    const flow = ctx.services.flow;
    expect(flow.canContinue).toBe(true);
    ctx.run.score = 450;
    ctx.services.score.addKarma(0.5, 'test');
    flow.proceed();
    flow.returnToMenu();
    expect(ctx.state.current).toBe('MainMenu');
    expect(flow.phase).toBe('idle');
    expect(flow.canContinue).toBe(true);

    flow.continueShift();
    expect(ctx.state.current).toBe('ActionMode');
    expect(ctx.run.floorId).toBe('second-floor');
    expect(ctx.run.day).toBe(1);
    expect(ctx.run.score).toBe(450);
    expect(ctx.run.karmaMultiplier).toBeCloseTo(1.5, 9);
    expect(f.last('runStarted')!.payload).toMatchObject({ floorId: 'second-floor', newGame: false });

    // "Play" is a new run: day 1, first floor, score 0, karma 1. The career (XP) stays.
    ctx.player.stats.addXp(40, 'test', true);
    const xp = ctx.player.stats.totalXp;
    flow.returnToMenu();
    flow.startShift();
    expect(ctx.run.floorId).toBe('lobby');
    expect(ctx.run.score).toBe(0);
    expect(ctx.run.karmaMultiplier).toBe(1);
    expect(f.last('runStarted')!.payload).toMatchObject({ newGame: true, day: 1 });
    expect(ctx.player.stats.totalXp).toBeLessThanOrEqual(xp);
    // ...unless the menu asked for a clean career.
    ctx.upgrades.addCurrency(30);
    flow.returnToMenu();
    flow.startShift(undefined, { resetCareer: true });
    expect(ctx.player.stats.totalXp).toBe(0);
    expect(ctx.upgrades.currency).toBe(0);
    f.dispose();
  });

  it('a restart takes back everything the attempt earned: score, karma, XP and currency', () => {
    const f = createFight({ seed: 34 });
    const ctx = f.ctx;
    const flow = ctx.services.flow;
    const before = { score: ctx.run.score, karma: ctx.run.karmaMultiplier, xp: ctx.player.stats.totalXp, currency: ctx.upgrades.currency };
    for (let attempt = 0; attempt < 3; attempt++) {
      const thug = f.spawn('thug', 0, 2, { alerted: true });
      ctx.damage.deal({ target: thug, attacker: ctx.player, amount: 1e6, kind: 'melee', nonLethal: true });
      ctx.services.score.goodDeed('test');
      expect(ctx.run.score).toBeGreaterThan(before.score);
      expect(ctx.player.stats.totalXp).toBeGreaterThan(before.xp);
      expect(ctx.upgrades.currency).toBeGreaterThan(before.currency);
      flow.restartFloor();
      expect({ score: ctx.run.score, karma: ctx.run.karmaMultiplier, xp: ctx.player.stats.totalXp, currency: ctx.upgrades.currency }).toEqual(before);
    }
    // Leaving an unfinished floor for the menu does the same: "Continue" starts that floor again.
    const thug = f.spawn('thug', 0, 2, { alerted: true });
    ctx.damage.deal({ target: thug, attacker: ctx.player, amount: 1e6, kind: 'melee', nonLethal: true });
    flow.returnToMenu();
    expect(ctx.player.stats.totalXp).toBe(before.xp);
    expect(ctx.upgrades.currency).toBe(before.currency);
    expect(flow.canContinue).toBe(true);
    f.dispose();
  });

  it('game over -> menu ends the run: runEnded for the leaderboard and nothing left to continue', () => {
    const f = createFight({ seed: 34 });
    const ctx = f.ctx;
    const flow = ctx.services.flow;
    ctx.run.score = 1234;
    ctx.damage.deal({ target: ctx.player, attacker: null, amount: 1e6, kind: 'melee' });
    f.until(() => ctx.state.current === 'GameOver', 600);
    expect(ctx.state.current).toBe('GameOver');
    expect(f.last('gameStateChanged')!.payload.payload).toMatchObject({ outcome: 'defeated', nextFloorId: null });
    flow.returnToMenu();
    expect(ctx.state.current).toBe('MainMenu');
    expect(f.last('runEnded')!.payload).toMatchObject({ outcome: 'defeated', score: 1234, day: 1, floorId: 'lobby' });
    expect(flow.canContinue).toBe(false);
    // The leaderboard holds the result until a name is given.
    const board = ctx.services.leaderboard;
    expect(board.pending).toMatchObject({ score: 1234, outcome: 'defeated' });
    expect(board.submitPending('  Alex\n ')).toBe(1);
    expect(board.entries[0]).toMatchObject({ name: 'Alex', score: 1234 });
    expect(board.pending).toBeNull();
    expect(f.last('leaderboardChanged')!.payload.rank).toBe(1);
    // advance() from the game-over screen restarts the floor.
    flow.startShift();
    ctx.damage.deal({ target: ctx.player, attacker: null, amount: 1e6, kind: 'melee' });
    f.until(() => ctx.state.current === 'GameOver', 600);
    flow.advance();
    expect(ctx.state.current).toBe('ActionMode');
    expect(ctx.player.alive).toBe(true);
    f.dispose();
  });

  it('objectives and robberyStarted: the director says what to do now', () => {
    const f = createFight({ seed: 34, start: false, waves: true });
    const ctx = f.ctx;
    const flow = ctx.services.flow;
    expect(flow.objectives).toEqual([]);
    flow.startShift();
    expect(f.last('robberyStarted')!.payload).toEqual({ floorId: 'lobby' });
    expect(flow.objectives.map((o) => [o.id, o.done])).toEqual([['clear-floor', false]]);
    ctx.services.waves.load([]);
    ctx.events.emit('allWavesCleared', { floorId: 'lobby' });
    expect(flow.phase).toBe('cleared');
    const exit = flow.objectives.find((o) => o.id === 'reach-exit');
    expect(exit).toMatchObject({ done: false, textKey: 'flow.objective.exit' });
    expect(exit!.position).toMatchObject({ x: ctx.level!.exits[0]!.x, z: ctx.level!.exits[0]!.z });
    expect(f.last('objectivesChanged')!.payload.objectives).toBe(flow.objectives);
    for (const o of flow.objectives) expect(ctx.loc.has(o.textKey)).toBe(true);
    flow.returnToMenu();
    expect(flow.objectives).toEqual([]);
    f.dispose();
  });

  it('without the flow plugin the buttons still work through the default director', () => {
    const game = new Game({ storage: null, noAutoPlugins: true });
    game.boot();
    const flow = game.ctx.services.flow;
    expect(flow).toBeInstanceOf(NullFlowDirector);
    flow.startShift();
    expect(game.ctx.state.current).toBe('ActionMode');
    flow.returnToMenu();
    expect(game.ctx.state.current).toBe('MainMenu');
    game.dispose();
  });
});

describe('determinism with a fight', () => {
  const run = (): string => {
    const f = createFight({ seed: 'brawl', waves: true });
    const ctx = f.ctx;
    const s = f.game.scripted;
    f.ticks(60 * 6);
    for (let i = 0; i < 40; i++) {
      if (i % 3 === 0) s.press('attackLight');
      if (i % 11 === 0) s.press('attackHeavy');
      if (i % 7 === 0) s.press('dash');
      if (i === 5) s.press('visor');
      if (i % 5 === 0) s.hold('moveForward');
      else s.release('moveForward');
      f.ticks(17);
    }
    const out = JSON.stringify({
      tick: ctx.time.tick,
      state: ctx.state.current,
      hero: [ctx.player.position.x, ctx.player.position.z, ctx.player.stats.health, ctx.player.stats.visorEnergy, ctx.player.stats.totalXp],
      combo: ctx.player.combat.comboCount,
      enemies: ctx.services.enemies.enemies.map((e) => [e.id, e.aiState, e.position.x, e.position.z, e.health, e.facing]),
      waves: [ctx.services.waves.waveIndex, ctx.services.waves.remaining],
      score: ctx.services.score.score,
      rng: ctx.rng.getState(),
      events: f.log.length,
      hits: f.events('attackHit').map((e) => [e.tick, e.payload.result.applied]),
      hurt: f.events('playerDamaged').map((e) => [e.tick, e.payload.applied]),
    });
    f.dispose();
    return out;
  };

  it('the same seed and inputs replay a whole fight bit for bit', () => {
    const a = run();
    const b = run();
    expect(a).toBe(b);
    const parsed = JSON.parse(a) as { hits: unknown[]; enemies: unknown[]; tick: number };
    // Something did happen in that fight.
    expect(parsed.hits.length + parsed.enemies.length).toBeGreaterThan(0);
  });
});

/**
 * Enemy types floors may name before their files exist (src/core/ids.ts ENEMY_TYPE_IDS). The list
 * never needs editing when a type lands: registered or planned, both are fine.
 */
const PLANNED_ENEMY_TYPES: readonly string[] = [...ENEMY_TYPE_IDS, ...DEPLOYABLE_TYPE_IDS];

describe('stage-1 gaps', () => {
  it('every floor names only registered or planned enemy types', () => {
    const registries = createRegistries();
    const known = { has: (id: string): boolean => registries.enemies.has(id) || PLANNED_ENEMY_TYPES.includes(id) };
    const materials = new MaterialLibrary();
    for (const def of registries.floors.all()) {
      const level = LevelBuilder.build(def, { materials, props: registries.props, interactables: registries.interactables });
      expect(validateLevel(level, { enemyTypes: known })).toEqual([]);
      level.dispose();
    }
    materials.dispose();
  });


  it('validateLevel checks wave enemy types when given the registry', () => {
    const registries = createRegistries();
    const materials = new MaterialLibrary();
    const level = LevelBuilder.build(lobby, { materials, props: registries.props, interactables: registries.interactables });
    // Whatever enemy types other modules have registered by now, the check is made against the thug alone.
    const named = [...new Set(lobby.waves.flatMap((w) => w.groups.map((g) => g.enemyType)))];
    const unknown = named.filter((t) => t !== 'thug');
    expect(unknown.length).toBeGreaterThan(0);
    const problems = validateLevel(level, { enemyTypes: new Set(['thug']) });
    expect(problems.filter((p) => !p.includes('unknown enemy type'))).toEqual([]);
    for (const type of unknown) expect(problems.some((p) => p.includes(`unknown enemy type "${type}"`))).toBe(true);
    expect(problems.some((p) => p.includes('"thug"'))).toBe(false);
    expect(validateLevel(level, { enemyTypes: new Set(named) })).toEqual([]);
    expect(validateLevel(level)).toEqual([]);
    level.dispose();
    materials.dispose();
  });

  it('UpgradeManager.setRank and resetAll write the save', () => {
    const storage = memoryStorage();
    const f = createFight({ storage, start: false });
    const ctx = f.ctx;
    ctx.registries.upgrades.register({ id: 'test-rank', branch: 'employee', nameKey: 'x', descriptionKey: 'x', maxRank: 3, baseCost: 10 } as never, 'test');
    const saved = (): Record<string, number> => {
      const save = new LocalStorageSaveSystem(storage);
      save.load();
      return save.data.profile.upgrades;
    };
    expect(saved()).toEqual({});
    ctx.upgrades.setRank('test-rank', 2);
    expect(saved()).toEqual({ 'test-rank': 2 });
    ctx.upgrades.resetAll();
    expect(saved()).toEqual({});
    f.dispose();
  });
});
