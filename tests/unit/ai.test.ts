import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttackTokenPool } from '../../src/ai/AttackTokens';
import type { EnemyController } from '../../src/ai/EnemyController';
import { dayScaling, enemyLevelFactor } from '../../src/configs/balance';
import { ENEMY_AI_STATES, type EnemyAttackDefinition, type EnemyTypeDefinition } from '../../src/configs/EnemyDefinition';
import type { EnemyHandle } from '../../src/core/contracts';
import { createRegistries } from '../../src/core/registries';
import { createFight, enemyType, type Fight } from './_fight';

const ctrl = (e: EnemyHandle): EnemyController => e as EnemyController;
const dist = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);

describe('thug: the basic enemy is data on the standard state machine', () => {
  it('is discovered from src/ai/types and carries the TZ numbers', () => {
    const registries = createRegistries();
    const thug = registries.enemies.require('thug');
    expect(thug.stats.detectionRadius).toBe(12);
    expect(thug.stats.attackRange).toBe(2.2);
    expect(thug.stats.attackCooldown).toBe(1.5);
    expect(thug.stats.attackDamage).toBe(12);
    expect(thug.attacks).toHaveLength(1);
    expect(thug.attacks[0]).toMatchObject({ kind: 'melee', damageScale: 1, range: 2.2 });
    // A visible wind-up, and no hooks: the public data API is all it needs.
    expect(thug.attacks[0]!.windup).toBeGreaterThanOrEqual(0.4);
    expect(thug.hooks).toBeUndefined();
    expect(ENEMY_AI_STATES).toEqual(['Patrol', 'Alert', 'Chase', 'Attack', 'Stunned', 'Downed']);
  });
});

describe('enemy state machine at the TZ distances', () => {
  let f: Fight;
  beforeEach(() => {
    f = createFight({ seed: 21 });
    f.place(0, -3, 0);
    f.clearLog();
  });
  afterEach(() => f.dispose());

  const states = (id: number): string[] => f.events('enemyStateChanged').filter((e) => e.payload.enemyId === id).map((e) => e.payload.to);

  it('Patrol -> Alert only inside 12 m', () => {
    const outside = f.spawn('thug', 0, 9.2, { facing: Math.PI });
    expect(outside.distanceToTarget).toBeCloseTo(12.2, 6);
    f.ticks(30);
    expect(outside.aiState).toBe('Patrol');
    outside.despawn();
    const inside = f.spawn('thug', 0, 8.8, { facing: Math.PI });
    expect(inside.distanceToTarget).toBeCloseTo(11.8, 6);
    f.ticks(1);
    expect(inside.aiState).toBe('Alert');
  });

  it('needs the hero in its field of view, unless he is right next to it', () => {
    // Looking the other way (yaw 0 = +Z, the hero is at -Z).
    const thug = f.spawn('thug', 0, 5, { facing: 0 });
    f.ticks(30);
    expect(thug.aiState).toBe('Patrol');
    f.place(0, 2.4, 0);
    expect(thug.distanceToTarget).toBeCloseTo(2.6, 6);
    f.ticks(5);
    expect(thug.aiState).toBe('Patrol');
    f.place(0, 2.7, 0);
    f.ticks(1);
    expect(thug.aiState).toBe('Alert');
  });

  it('needs a line of sight: a column hides the hero', () => {
    const world = f.ctx.level!.collision;
    f.place(5, -4.5, 0);
    const thug = f.spawn('thug', 5, 0.5, { facing: Math.PI });
    expect(world.hasLineOfSight(5, 0.5, 5, -4.5)).toBe(false);
    expect(thug.canSeeTarget).toBe(false);
    f.ticks(30);
    expect(thug.aiState).toBe('Patrol');
    f.place(8, -4.5, 0);
    expect(world.hasLineOfSight(5, 0.5, 8, -4.5)).toBe(true);
    f.ticks(1);
    expect(thug.aiState).toBe('Alert');
  });

  it('Alert shows the "!" cue for the noticing delay, then the chase begins', () => {
    const thug = f.spawn('thug', 0, 5, { facing: Math.PI });
    f.ticks(1);
    expect(thug.aiState).toBe('Alert');
    expect(ctrl(thug).visuals.alertVisible).toBe(true);
    const z = thug.position.z;
    f.ticks(30);
    expect(thug.aiState).toBe('Alert');
    expect(thug.position.z).toBe(z);
    f.until(() => thug.aiState === 'Chase', 20);
    expect(thug.timeInState).toBe(0);
    expect(ctrl(thug).visuals.alertVisible).toBe(false);
    const changes = f.events('enemyStateChanged');
    // The initial state is announced too (from null).
    expect(changes.map((e) => [e.payload.from, e.payload.to])).toEqual([
      [null, 'Patrol'],
      ['Patrol', 'Alert'],
      ['Alert', 'Chase'],
    ]);
    expect((changes[2]!.tick - changes[1]!.tick) / 60).toBeCloseTo(thug.stats.alertDelay, 1);
  });

  it('Chase -> Attack at 2.2 m; Attack -> Chase beyond 2.64 m; Chase -> Patrol beyond 18 m', () => {
    const ctx = f.ctx;
    ctx.player.stats.setBase('maxHealth', 100000);
    ctx.player.revive();
    const thug = f.spawn('thug', 0, 5, { facing: Math.PI, alerted: true });
    expect(thug.aiState).toBe('Chase');
    let previous = thug.distanceToTarget;
    f.until(() => {
      if (thug.aiState === 'Attack') return true;
      previous = thug.distanceToTarget;
      return false;
    }, 300);
    // It switched in the first step at which the distance was inside the attack range.
    expect(previous).toBeLessThanOrEqual(2.2);
    expect(previous).toBeGreaterThan(2.2 - thug.stats.chaseSpeed / 60 - 1e-6);

    // Between attacks: 2.5 m is still inside 1.2 x range, 2.7 m is not.
    expect(f.until(() => thug.currentAttack === null && thug.attackCooldownLeft > 0.2, 300)).toBeGreaterThan(0);
    f.place(thug.position.x, thug.position.z - 2.5, 0);
    f.ticks(1);
    expect(thug.aiState).toBe('Attack');
    f.place(thug.position.x, thug.position.z - 2.7, 0);
    f.ticks(1);
    expect(thug.aiState).toBe('Chase');

    // The chase goes on at 17 m and is given up beyond 1.5 x 12 = 18 m.
    f.place(-8.5, 0, 0);
    ctrl(thug).body!.x = 8.5;
    ctrl(thug).body!.z = 0;
    f.ticks(1);
    expect(thug.distanceToTarget).toBeGreaterThan(16.5);
    expect(thug.aiState).toBe('Chase');
    f.place(-18, 0, 0);
    ctrl(thug).body!.x = 0.6;
    ctrl(thug).body!.z = 0;
    f.ticks(2);
    expect(thug.distanceToTarget).toBeGreaterThan(18);
    expect(thug.aiState).toBe('Patrol');
    expect(states(thug.id).slice(-3)).toEqual(['Attack', 'Chase', 'Patrol']);
    // It walks to where the hero was last seen instead of running after him.
    f.ticks(30);
    expect(thug.aiState).toBe('Patrol');
    expect(ctrl(thug).speed).toBeCloseTo(thug.stats.moveSpeed, 1);
  });

  it('attack: a 0.55 s visible wind-up, then 12 damage, then 1.5 s until the next swing', () => {
    const ctx = f.ctx;
    f.place(0, 0, 0);
    const thug = f.spawn('thug', 0, 1.9, { facing: Math.PI, alerted: true });
    f.until(() => f.events('enemyAttackTelegraphed').length === 1, 120);
    const telegraph = f.last('enemyAttackTelegraphed')!;
    expect(telegraph.payload).toMatchObject({ enemyId: thug.id, enemyType: 'thug', attackId: 'swing', windup: 0.55 });
    expect(thug.aiState).toBe('Attack');
    expect(thug.attackPhase).toBe('windup');
    expect(thug.telegraphing).toBe(true);
    expect(thug.hasAttackToken).toBe(true);
    expect(ctx.services.enemies.tokens.inUse).toBe(1);
    // Nothing lands during the wind-up.
    f.ticks(25);
    expect(thug.attackPhase).toBe('windup');
    expect(ctx.player.stats.health).toBe(100);

    f.until(() => f.events('enemyAttackHit').length === 1, 30);
    const hit = f.last('enemyAttackHit')!;
    expect((hit.tick - telegraph.tick) / 60).toBeCloseTo(0.55, 2);
    expect(hit.payload).toMatchObject({ enemyId: thug.id, attackId: 'swing', targetId: ctx.player.id, applied: 12 });
    expect(ctx.player.stats.health).toBe(88);
    const damaged = f.last('playerDamaged')!.payload;
    expect(damaged.info.kind).toBe('melee');
    expect(damaged.info.attacker).toBe(thug);
    expect(damaged.info.sourceId).toBe('thug.swing');
    expect(damaged.info.nonLethal).toBe(true);
    expect(thug.telegraphing).toBe(false);

    // Recovery, token back, and the next swing 1.5 s after the first one began.
    f.until(() => thug.currentAttack === null, 60);
    expect(thug.hasAttackToken).toBe(false);
    f.until(() => f.events('enemyAttackTelegraphed').length === 2, 120);
    // Exactly 90 steps: rounding noise in the timer must not cost a step.
    expect(f.last('enemyAttackTelegraphed')!.tick - telegraph.tick).toBe(90);
    f.until(() => f.events('enemyAttackHit').length === 2, 60);
    expect(ctx.player.stats.health).toBe(76);
  });

  it('a dash through the active frames avoids the hit', () => {
    const ctx = f.ctx;
    f.place(0, 0, 0);
    const thug = f.spawn('thug', 0, 1.9, { facing: Math.PI, alerted: true });
    f.until(() => f.events('enemyAttackTelegraphed').length === 1, 120);
    // The swing lands 33 steps after the telegraph; dash just before it.
    f.ticks(30);
    expect(thug.attackPhase).toBe('windup');
    f.game.scripted.press('dash');
    f.until(() => thug.attackPhase === 'active', 10);
    expect(ctx.player.controller.isDashing).toBe(true);
    expect(ctx.player.controller.isInvulnerable).toBe(true);
    f.until(() => thug.currentAttack === null, 60);
    expect(f.events('enemyAttackDodged').map((e) => e.payload)).toEqual([{ enemyId: thug.id, attackId: 'swing', targetId: ctx.player.id }]);
    expect(f.events('enemyAttackHit')).toHaveLength(0);
    expect(f.events('damageBlocked').map((e) => e.payload.cancelReason)).toEqual(['invulnerable']);
    expect(ctx.player.stats.health).toBe(100);
    expect(f.events('playerDamaged')).toHaveLength(0);
  });

  it('stepping out of reach during the wind-up makes the swing miss', () => {
    const ctx = f.ctx;
    f.place(0, 0, 0);
    const thug = f.spawn('thug', 0, 1.9, { facing: Math.PI, alerted: true });
    f.until(() => f.events('enemyAttackTelegraphed').length === 1, 120);
    f.place(0, -4, 0);
    f.until(() => thug.currentAttack === null, 90);
    expect(f.events('enemyAttackHit')).toHaveLength(0);
    expect(f.events('enemyAttackDodged')).toHaveLength(0);
    expect(ctx.player.stats.health).toBe(100);
  });

  it('Stunned: a stun or a hit interrupts the wind-up; the timer brings it back to Chase', () => {
    const ctx = f.ctx;
    f.place(0, 0, 0);
    const thug = f.spawn('thug', 0, 1.9, { facing: Math.PI, alerted: true });
    f.until(() => f.events('enemyAttackTelegraphed').length === 1, 120);
    f.ticks(10);
    ctx.damage.deal({ target: thug, attacker: ctx.player, amount: 5, kind: 'melee' });
    expect(thug.aiState).toBe('Stunned');
    expect(thug.currentAttack).toBeNull();
    expect(thug.attackPhase).toBe('none');
    expect(thug.telegraphing).toBe(false);
    expect(thug.hasAttackToken).toBe(false);
    f.ticks(40);
    // The flinch (0.28 s) is over and the interrupted swing never landed.
    expect(thug.aiState).not.toBe('Stunned');
    expect(ctx.player.stats.health).toBe(100);

    thug.stun(1);
    expect(thug.aiState).toBe('Stunned');
    const z = thug.position.z;
    f.ticks(50);
    expect(thug.aiState).toBe('Stunned');
    expect(thug.position.z).toBe(z);
    f.ticks(15);
    expect(['Chase', 'Attack']).toContain(thug.aiState);
  });

  it('Downed: knocked out for good, zip-tied, then fades and leaves the scene', () => {
    const ctx = f.ctx;
    const balance = ctx.config.balance;
    const thug = f.spawn('thug', 0, 5, { facing: Math.PI, alerted: true });
    const bodies = ctx.level!.collision.bodies.length;
    thug.knockOut();
    expect(thug.aiState).toBe('Downed');
    expect(thug.knockedOut).toBe(true);
    expect(thug.alive).toBe(false);
    expect(thug.health).toBe(0);
    expect(thug.body!.enabled).toBe(false);
    expect(ctx.services.enemies.aliveCount).toBe(0);
    expect(ctx.services.enemies.enemies).toHaveLength(1);
    expect(f.events('enemyDowned').map((e) => e.payload.enemyId)).toEqual([thug.id]);
    // Nothing gets it up again.
    expect(thug.setState('Chase')).toBe(false);
    thug.stun(1);
    expect(thug.aiState).toBe('Downed');
    expect(ctx.damage.deal({ target: thug, attacker: ctx.player, amount: 10, kind: 'melee' }).cancelReason).toBe('dead');

    const downTick = f.last('enemyDowned')!.tick;
    f.ticks(Math.round(balance.enemyDownedTieDelay * 60) - 3);
    expect(ctrl(thug).tiedUp).toBe(false);
    f.ticks(6);
    expect(ctrl(thug).tiedUp).toBe(true);
    f.until(() => f.events('enemyDespawned').length === 1, 400);
    const gone = f.last('enemyDespawned')!;
    expect(gone.payload).toMatchObject({ enemyId: thug.id, wasDowned: true });
    const total = balance.enemyDownedTieDelay + balance.enemyDownedFadeDelay + balance.enemyDownedFadeTime;
    expect((gone.tick - downTick) / 60).toBeCloseTo(total, 1);
    expect(ctx.services.enemies.enemies).toHaveLength(0);
    expect(ctx.services.enemies.getById(thug.id)).toBeUndefined();
    expect(ctx.level!.collision.bodies.length).toBe(bodies - 1);
    // A knock-out without a hit is not a defeat by the hero: no reward event.
    expect(f.events('enemyDefeated')).toHaveLength(0);
  });

  it('comes in through an entry door and heads for the hero', () => {
    const ctx = f.ctx;
    f.place(0, 0, 0);
    const entry = ctx.level!.getEnemyEntry('main-door')!;
    const thug = f.spawn('thug', 99, 99, { entryId: 'main-door', alerted: true });
    expect(thug.position).toEqual({ x: entry.outside.x, z: entry.outside.z });
    expect(ctrl(thug).entering).toBe(true);
    expect(thug.aiState).toBe('Patrol');
    f.until(() => !ctrl(thug).entering, 300);
    expect(dist(thug.position, entry)).toBeLessThan(0.3);
    expect(thug.aiState).toBe('Chase');
    f.until(() => thug.aiState === 'Attack', 400);
    expect(thug.distanceToTarget).toBeLessThanOrEqual(2.2);
  });

  it('walks its patrol route until it notices the hero', () => {
    f.place(-18, -8, 0);
    const thug = f.spawn('thug', -11, 9.5, { patrolRoute: 'nave-loop' });
    f.ticks(60 * 5);
    expect(thug.aiState).toBe('Patrol');
    // One second of waiting at the first point, then east along the route at walking pace.
    expect(thug.position.x).toBeGreaterThan(-11 + 2.2 * 3.5);
    expect(thug.position.z).toBeCloseTo(9.5, 0);
    f.place(thug.position.x + 6, 9.5, 0);
    f.ticks(2);
    expect(thug.aiState).toBe('Alert');
  });

  it('a shout at the start of the chase alerts allies nearby', () => {
    const scout = f.spawn('thug', 0, 5, { facing: Math.PI });
    // Too far from the hero to notice him and looking away; 5 m from the scout.
    const near = f.spawn('thug', 3, 9, { facing: 0 });
    const far = f.spawn('thug', 16, 9, { facing: 0 });
    f.until(() => scout.aiState === 'Chase', 60);
    expect(near.aiState).toBe('Alert');
    expect(far.aiState).toBe('Patrol');
  });

  it('level and day scale health and damage', () => {
    const ctx = f.ctx;
    const balance = ctx.config.balance;
    const base = f.spawn('thug', 10, 0);
    expect(base.level).toBe(1);
    expect(base.maxHealth).toBe(60);
    expect(base.attackDamage).toBe(12);

    const veteran = f.spawn('thug', 12, 0, { level: 4 });
    expect(veteran.level).toBe(4);
    expect(veteran.maxHealth).toBeCloseTo(60 * 1.24, 9);
    expect(veteran.attackDamage).toBeCloseTo(12 * 1.24, 9);
    expect(veteran.health).toBe(veteran.maxHealth);

    ctx.run.day = 2;
    const day = dayScaling(2, balance);
    const later = f.spawn('thug', 14, 0, { levelBonus: 2 });
    expect(later.level).toBe(1 + day.enemyLevelBonus + 2);
    const factor = enemyLevelFactor(later.level, balance);
    expect(later.maxHealth).toBeCloseTo(60 * factor * day.enemyHealthMultiplier, 9);
    expect(later.attackDamage).toBeCloseTo(12 * factor * day.enemyDamageMultiplier, 9);
    expect(later.maxHealth).toBeGreaterThan(veteran.maxHealth);
  });
});

describe('enemy manager', () => {
  let f: Fight;
  beforeEach(() => {
    f = createFight({ seed: 4 });
    f.place(0, 0, 0);
    f.clearLog();
  });
  afterEach(() => f.dispose());

  it('spawns registered types only and reports an unknown one once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const enemies = f.ctx.services.enemies;
    expect(enemies.spawn('nobody', 0, 5)).toBeNull();
    expect(enemies.spawn('nobody', 0, 5)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('"nobody"');
    warn.mockRestore();
    const thug = enemies.spawn('thug', 0, 5);
    expect(thug).not.toBeNull();
    expect(f.events('enemySpawned').map((e) => e.payload)).toEqual([{ enemyId: thug!.id, enemyType: 'thug', level: 1, waveId: null, x: 0, z: 5 }]);
    expect(enemies.getById(thug!.id)).toBe(thug);
    expect(thug!.team).toBe('enemy');
    expect(thug!.radius).toBe(0.4);
    expect(thug!.body!.owner).toBe(thug);
  });

  it('queryRadius returns the fighting enemies in range, nearest first', () => {
    const enemies = f.ctx.services.enemies;
    const far = f.spawn('thug', 0, 6, { facing: 0 });
    const near = f.spawn('thug', 0, -3, { facing: Math.PI });
    const mid = f.spawn('thug', 4, 0, { facing: Math.PI / 2 });
    const out = f.spawn('thug', 0, 10, { facing: 0 });
    const found: EnemyHandle[] = [];
    expect(enemies.queryRadius({ x: 0, z: 0 }, 7, found)).toBe(found);
    expect(found.map((e) => e.id)).toEqual([near.id, mid.id, far.id]);
    mid.knockOut();
    found.length = 0;
    expect(enemies.queryRadius({ x: 0, z: 0 }, 20, found).map((e) => e.id)).toEqual([near.id, far.id, out.id]);
    expect(enemies.aliveCount).toBe(3);
    expect(enemies.knockOutAll()).toBe(3);
    expect(enemies.aliveCount).toBe(0);
    enemies.clear();
    expect(enemies.enemies).toHaveLength(0);
    expect(f.events('enemyDespawned')).toHaveLength(4);
  });
});

describe('attack tokens', () => {
  it('the pool hands out at most `capacity` tokens', () => {
    const pool = new AttackTokenPool(2);
    expect(pool.request(1)).toBe(true);
    // Asking again confirms the token already held.
    expect(pool.request(1)).toBe(true);
    expect(pool.inUse).toBe(1);
    expect(pool.request(2)).toBe(true);
    expect(pool.available).toBe(0);
    expect(pool.request(3)).toBe(false);
    expect(pool.holds(3)).toBe(false);
    pool.release(1);
    expect(pool.holds(1)).toBe(false);
    expect(pool.request(3)).toBe(true);
    // A big attack may take several tokens; a cost of 0 never waits.
    pool.clear();
    expect(pool.request(7, 2)).toBe(true);
    expect(pool.request(8, 1)).toBe(false);
    expect(pool.request(9, 0)).toBe(true);
    expect(pool.holds(9)).toBe(false);
    pool.capacity = 3;
    expect(pool.request(8, 1)).toBe(true);
    expect(pool.inUse).toBe(3);
  });

  const crowd = (capacity: number | null): { maxAttackers: number; maxTokens: number; attackers: number; circling: number } => {
    const f = createFight({ seed: 9 });
    const ctx = f.ctx;
    f.place(0, 0, 0);
    ctx.player.stats.setBase('maxHealth', 100000);
    ctx.player.revive();
    const tokens = ctx.services.enemies.tokens;
    if (capacity !== null) tokens.capacity = capacity;
    const thugs = [
      f.spawn('thug', 0, 4, { alerted: true }),
      f.spawn('thug', 4, 0, { alerted: true }),
      f.spawn('thug', -4, 0, { alerted: true }),
      f.spawn('thug', 0, -4, { alerted: true }),
      f.spawn('thug', 3, 3, { alerted: true }),
    ];
    let maxAttackers = 0;
    let maxTokens = 0;
    let circling = 0;
    const seen = new Set<number>();
    for (let i = 0; i < 60 * 20; i++) {
      f.ticks(1);
      let attacking = 0;
      for (const t of thugs) {
        if (t.currentAttack) {
          attacking++;
          seen.add(t.id);
          expect(t.hasAttackToken).toBe(true);
        } else if (tokens.available === 0 && ctrl(t).speed > 0.5 && t.distanceToTarget > 2.6 && t.distanceToTarget < 4.6) {
          circling++;
        }
      }
      maxAttackers = Math.max(maxAttackers, attacking);
      maxTokens = Math.max(maxTokens, tokens.inUse);
    }
    f.dispose();
    return { maxAttackers, maxTokens, attackers: seen.size, circling };
  };

  it('with five thugs on the hero never more than two attack at once; the others circle', () => {
    const result = crowd(null);
    expect(result.maxAttackers).toBe(2);
    expect(result.maxTokens).toBe(2);
    // Everybody gets a turn over time, and those who wait keep moving around the hero.
    expect(result.attackers).toBeGreaterThanOrEqual(4);
    expect(result.circling).toBeGreaterThan(60);
  });

  it('the limit follows the pool capacity', () => {
    expect(crowd(1).maxAttackers).toBe(1);
    expect(crowd(4).maxAttackers).toBeGreaterThanOrEqual(3);
  });
});

// ---- later enemy kinds, proven on the same public API ---------------------------------------------

const SHOT: EnemyAttackDefinition = {
  id: 'shot',
  kind: 'projectile',
  damageScale: 0.5,
  range: 10,
  minRange: 2,
  windup: 0.5,
  active: 0.1,
  recover: 0.4,
  projectile: { speed: 8, radius: 0.18, lifetime: 3, color: 0x66ccff },
};

const SHOOTER = enemyType('shooter', {
  stats: { maxHealth: 40, detectionRadius: 12, attackRange: 9, preferredRange: 7, moveSpeed: 2, chaseSpeed: 3.5, turnSpeed: 8, knockbackResistance: 0 },
  attacks: [SHOT],
  tags: ['ranged'],
});

describe('hooks: a ranged type is data (preferredRange + a projectile attack)', () => {
  let f: Fight;
  beforeEach(() => {
    f = createFight({ seed: 6, types: [SHOOTER, enemyType('bag')] });
    f.place(0, -3, 0);
    f.clearLog();
  });
  afterEach(() => f.dispose());

  it('shoots a slow visible bolt that hits through the damage pipeline', () => {
    const ctx = f.ctx;
    const shooter = f.spawn('shooter', 0, 4.5, { facing: Math.PI, alerted: true });
    f.until(() => f.events('projectileFired').length === 1, 240);
    const fired = f.last('projectileFired')!;
    expect(fired.payload).toMatchObject({ ownerId: shooter.id, sourceId: 'shooter.shot' });
    const telegraph = f.last('enemyAttackTelegraphed')!;
    expect((fired.tick - telegraph.tick) / 60).toBeCloseTo(0.5, 2);
    const flying = ctx.services.projectiles.list();
    expect(ctx.services.projectiles.activeCount).toBe(1);
    expect(flying[0]).toMatchObject({ speed: 8, team: 'enemy', reflected: false, radius: 0.18 });
    // Straight at the hero.
    expect(flying[0]!.dirX).toBeCloseTo(0, 3);
    expect(flying[0]!.dirZ).toBeCloseTo(-1, 3);
    const z0 = flying[0]!.z;
    f.ticks(30);
    expect(z0 - ctx.services.projectiles.list()[0]!.z).toBeCloseTo(4, 1);

    f.until(() => f.events('projectileHit').length === 1, 240);
    expect(f.last('projectileHit')!.payload).toMatchObject({ targetId: ctx.player.id, applied: 6 });
    const info = f.last('playerDamaged')!.payload.info;
    expect(info.kind).toBe('projectile');
    expect(info.attacker).toBe(shooter);
    expect(info.hasTag('projectile')).toBe(true);
    expect(ctx.player.stats.health).toBe(94);
    expect(ctx.services.projectiles.activeCount).toBe(0);
  });

  it('keeps its distance: closes in to the preferred range and backs off when the hero comes near', () => {
    const shooter = f.spawn('shooter', 0, 9, { facing: Math.PI, alerted: true });
    f.ctx.player.controller.setInvulnerable(1000);
    f.ticks(60 * 4);
    expect(shooter.distanceToTarget).toBeLessThan(9.5);
    expect(shooter.distanceToTarget).toBeGreaterThan(6);
    f.place(shooter.position.x, shooter.position.z - 2.5, 0);
    expect(shooter.distanceToTarget).toBeCloseTo(2.5, 6);
    // It gives ground between shots until the hero is no longer inside 60 % of its range.
    f.ticks(60 * 6);
    expect(shooter.distanceToTarget).toBeGreaterThan(7 * 0.6 - 0.1);
    expect(shooter.distanceToTarget).toBeLessThan(7.5);
  });

  it('the briefcase swing bats the bolt back at whoever fired it', () => {
    const ctx = f.ctx;
    f.place(0, 0, 0);
    const shooter = f.spawn('bag', 0, 9, { facing: Math.PI });
    const id = ctx.services.projectiles.fire({ owner: shooter, team: 'enemy', x: 0, z: 3, dirX: 0, dirZ: -1, speed: 8, radius: 0.18, lifetime: 3, damage: 6 });
    expect(id).not.toBeNull();
    f.game.scripted.press('attackLight');
    f.until(() => f.events('projectileReflected').length === 1, 30);
    expect(f.last('projectileReflected')!.payload).toEqual({ projectileId: id, byId: ctx.player.id });
    const bolt = ctx.services.projectiles.list()[0]!;
    expect(bolt.reflected).toBe(true);
    expect(bolt.team).toBe('player');
    expect(bolt.speed).toBeCloseTo(10, 6);
    expect(bolt.dirZ).toBeCloseTo(1, 2);
    f.until(() => f.events('projectileHit').length === 1, 120);
    expect(f.last('projectileHit')!.payload).toMatchObject({ projectileId: id, targetId: shooter.id, applied: 6 });
    const dealt = f.events('damageDealt').find((e) => e.payload.info.target === shooter)!.payload;
    expect(dealt.info.attacker).toBe(ctx.player);
    expect(dealt.info.hasTag('reflected')).toBe(true);
    expect(ctx.player.stats.health).toBe(100);
    // A reflected hit is the hero's hit: it feeds the combo.
    expect(ctx.player.combat.comboCount).toBe(1);
  });

  it('a reflecting interceptor on the receiver turns the bolt round too; a non-reflectable one just stops', () => {
    const ctx = f.ctx;
    f.place(0, 0, 0);
    const shooter = f.spawn('bag', 0, 9, { facing: Math.PI });
    const off = ctx.player.addDamageInterceptor({ id: 'mirror-shield', priority: 80, intercept: (info) => info.reflect() });
    const projectiles = ctx.services.projectiles;
    projectiles.fire({ owner: shooter, team: 'enemy', x: 0, z: 3, dirX: 0, dirZ: -1, speed: 8, radius: 0.18, lifetime: 3, damage: 6 });
    projectiles.fire({ owner: shooter, team: 'enemy', x: 0.2, z: 4, dirX: 0, dirZ: -1, speed: 8, radius: 0.18, lifetime: 3, damage: 6, reflectable: false });
    f.until(() => f.events('projectileHit').length === 2, 240);
    off();
    expect(f.events('projectileReflected')).toHaveLength(1);
    const hits = f.events('projectileHit').map((e) => e.payload);
    // The plain one was swallowed by the shield (no damage), the other came back to the shooter.
    expect(hits.find((h) => h.targetId === ctx.player.id)).toMatchObject({ applied: 0 });
    expect(hits.find((h) => h.targetId === shooter.id)).toMatchObject({ applied: 6 });
    expect(ctx.player.stats.health).toBe(100);
    expect(projectiles.reflectArc(0, 0, 0, 5, 360, ctx.player)).toBe(0);
  });

  it('walls stop it, time ends it, a dash goes through it, and the pool is bounded', () => {
    const ctx = f.ctx;
    const projectiles = ctx.services.projectiles;
    f.place(0, 0, Math.PI / 2);
    // Along the open row z = 0 into the east wall (x = 20).
    const toWall = projectiles.fire({ owner: null, team: 'enemy', x: 6, z: 0, dirX: 1, dirZ: 0, speed: 12, radius: 0.15, lifetime: 5, damage: 5 });
    const shortLived = projectiles.fire({ owner: null, team: 'enemy', x: 6, z: -1, dirX: 2, dirZ: 0, speed: 6, radius: 0.15, lifetime: 0.5, damage: 5 });
    f.until(() => f.events('projectileHit').length === 2, 200);
    const [first, second] = f.events('projectileHit');
    expect(first!.payload).toMatchObject({ projectileId: shortLived, targetId: null, applied: 0, colliderTag: null });
    expect(first!.tick / 60 - f.events('projectileFired')[1]!.tick / 60).toBeCloseTo(0.5, 1);
    expect(second!.payload).toMatchObject({ projectileId: toWall, targetId: null, applied: 0 });
    // Where it ended and what stopped it: the east wall.
    expect(second!.payload.x).toBeGreaterThan(19);
    expect(typeof second!.payload.colliderTag).toBe('string');
    // 13-14 m to the wall at 12 m/s.
    expect((second!.tick - f.events('projectileFired')[0]!.tick) / 60).toBeGreaterThan(1.0);
    expect((second!.tick - f.events('projectileFired')[0]!.tick) / 60).toBeLessThan(1.25);

    // Invulnerable (as during a dash): the bolt passes and flies on.
    f.clearLog();
    ctx.player.controller.setInvulnerable(2);
    projectiles.fire({ owner: null, team: 'enemy', x: -3, z: 0, dirX: 1, dirZ: 0, speed: 10, radius: 0.15, lifetime: 5, damage: 5 });
    f.ticks(45);
    expect(f.events('damageBlocked').map((e) => e.payload.cancelReason)).toEqual(['invulnerable']);
    expect(projectiles.activeCount).toBe(1);
    expect(projectiles.list()[0]!.x).toBeGreaterThan(2);
    expect(ctx.player.stats.health).toBe(100);

    projectiles.clear();
    expect(projectiles.activeCount).toBe(0);
    let fired = 0;
    for (let i = 0; i < 60; i++) {
      if (projectiles.fire({ owner: null, team: 'enemy', x: 6, z: 0, dirX: 1, dirZ: 0, speed: 1, radius: 0.1, lifetime: 9, damage: 1 }) !== null) fired++;
    }
    expect(fired).toBe(48);
    expect(projectiles.activeCount).toBe(48);
    // A slot freed by a finished shot is used again.
    projectiles.clear();
    expect(projectiles.fire({ owner: null, team: 'enemy', x: 6, z: 0, dirX: 1, dirZ: 0, speed: 1, radius: 0.1, lifetime: 9, damage: 1 })).not.toBeNull();
    // Nonsense specs are refused.
    expect(projectiles.fire({ owner: null, team: 'enemy', x: 6, z: 0, dirX: 0, dirZ: 0, speed: 1, radius: 0.1, lifetime: 9, damage: 1 })).toBeNull();
  });
});

describe('hooks: guarded, support and boss types on the same API', () => {
  let f: Fight;
  afterEach(() => f.dispose());

  it('guarded: chip damage, onGuard, and interceptDamage for a reflecting shield', () => {
    const guardCalls: Array<[number, boolean]> = [];
    const shielded = enemyType('shielded', {
      stats: { maxHealth: 500 },
      guard: { arc: 180, brokenByHeavy: true, breakStun: 1, chip: 0.2, recoverTime: 0.5 },
      hooks: {
        onGuard: (_enemy, info, broken) => void guardCalls.push([info.amount, broken]),
      },
    });
    const mirror = enemyType('mirror', {
      stats: { maxHealth: 500 },
      hooks: {
        interceptDamage: (enemy, info) => {
          enemy.memory.hits = ((enemy.memory.hits as number | undefined) ?? 0) + 1;
          if (info.kind === 'melee') info.reflect(0.5);
        },
      },
    });
    f = createFight({ seed: 3, types: [shielded, mirror] });
    const ctx = f.ctx;
    ctx.player.stats.setBase('critChance', 0);
    f.place(0, 0, 0);
    const g = f.spawn('shielded', 0, 1.5, { facing: Math.PI });

    // Light hit into the guard: 20 % gets through, no stagger.
    f.game.scripted.press('attackLight');
    f.until(() => f.events('attackHit').length === 1, 60);
    expect(f.last('attackHit')!.payload.result.applied).toBeCloseTo(3, 9);
    expect(guardCalls).toEqual([[3, false]]);
    expect(g.aiState).not.toBe('Stunned');
    // Heavy: breaks it (full damage, stunned), and the guard comes back after stun + recoverTime.
    f.until(() => !ctx.player.combat.isAttacking, 60);
    f.ticks(40);
    f.game.scripted.press('attackHeavy');
    f.until(() => f.events('attackHit').length === 2, 90);
    expect(f.last('attackHit')!.payload.result.applied).toBeCloseTo(33, 9);
    expect(guardCalls[1]).toEqual([33, true]);
    expect(g.isGuarding).toBe(false);
    expect(g.aiState).toBe('Stunned');
    f.ticks(Math.round((1 + 0.5) * 60) + 12);
    expect(g.isGuarding).toBe(true);
    g.setGuard(false);
    expect(g.isGuarding).toBe(false);

    // The mirror sends half of a melee hit back at the hero and takes nothing itself.
    ctx.services.enemies.clear();
    f.place(0, 0, 0);
    f.ticks(90);
    const m = f.spawn('mirror', 0, 1.5, { facing: Math.PI });
    f.clearLog();
    f.game.scripted.press('attackLight');
    f.until(() => f.events('attackHit').length === 1, 60);
    expect(f.last('attackHit')!.payload.result.cancelReason).toBe('reflected');
    expect(m.health).toBe(m.maxHealth);
    expect(m.memory.hits).toBe(1);
    expect(ctx.player.stats.health).toBe(92.5);
    expect(f.last('playerDamaged')!.payload.info.hasTag('reflected')).toBe(true);
  });

  it('support: an aura pulses on allies in range; onUpdate can deploy helpers; buffs change effective stats', () => {
    const pulses: number[][] = [];
    const medic = enemyType('medic', {
      stats: { maxHealth: 80 },
      aura: {
        radius: 6,
        interval: 1,
        apply: (enemy, allies) => {
          pulses.push(allies.map((a) => a.id));
          for (const ally of allies) {
            ally.heal(10);
            ally.setStatOverrides(`medic:${enemy.id}`, { attackDamage: 24 });
          }
        },
      },
      hooks: {
        onUpdate: (enemy, _dt, ctx) => {
          if (enemy.memory.deployed) return;
          enemy.memory.deployed = true;
          ctx.services.enemies.spawn('bag', enemy.position.x + 1.5, enemy.position.z, { ownerId: enemy.id });
        },
      },
    });
    f = createFight({ seed: 3, types: [medic, enemyType('bag', { stats: { maxHealth: 100 } })] });
    const ctx = f.ctx;
    f.place(-15, 0, 0);
    const m = f.spawn('medic', 8, 0);
    const hurt = f.spawn('thug', 8, 3, { facing: 0 });
    const away = f.spawn('thug', 8, 9, { facing: 0 });
    ctx.damage.deal({ target: hurt, amount: 35, kind: 'script' });
    ctx.damage.deal({ target: away, amount: 35, kind: 'script' });
    expect(hurt.health).toBe(25);
    f.ticks(1);
    const deployed = ctx.services.enemies.enemies.find((e) => e.ownerId === m.id);
    expect(deployed?.type).toBe('bag');
    f.ticks(60 * 2 + 5);
    expect(pulses.length).toBe(3);
    expect(pulses[2]).toEqual([hurt.id, deployed!.id]);
    expect(hurt.health).toBe(55);
    expect(away.health).toBe(25);
    // The buff is part of the effective stats and of the damage the ally deals.
    expect(hurt.stats.attackDamage).toBe(24);
    expect(hurt.attackDamage).toBe(24);
    expect(away.attackDamage).toBe(12);
    hurt.setStatOverrides(`medic:${m.id}`, null);
    expect(hurt.attackDamage).toBe(12);
    // Healing never goes over the maximum, and a knocked-out medic stops pulsing.
    hurt.heal(1000);
    expect(hurt.health).toBe(60);
    m.knockOut();
    const count = pulses.length;
    f.ticks(120);
    expect(pulses.length).toBe(count);
  });

  it('boss: health phases, a custom state, phase attacks, a special attack and reinforcements', () => {
    const calls: string[] = [];
    let specialSteps = 0;
    const chief: EnemyTypeDefinition = enemyType('chief', {
      stats: { maxHealth: 200, detectionRadius: 12, attackRange: 2.6, attackCooldown: 1.2, chaseSpeed: 3, moveSpeed: 2, turnSpeed: 8, attackDamage: 10, flinchDuration: 0.2 },
      attackTokens: 0,
      attacks: [
        { id: 'jab', kind: 'melee', damageScale: 1, range: 2.6, reach: 2.2, windup: 0.3, active: 0.1, recover: 0.3 },
        { id: 'slam', kind: 'area', damageScale: 2, range: 3.2, radius: 3.2, windup: 0.6, active: 0.1, recover: 0.5, superArmor: true },
        { id: 'summon', kind: 'special', damageScale: 0, range: 30, windup: 0.2, active: 0.1, recover: 0.2, cooldown: 60 },
      ],
      phases: [
        { id: 'calm', healthBelow: 1, attacks: ['jab'] },
        {
          id: 'furious',
          healthBelow: 0.5,
          stats: { attackDamage: 20, attackCooldown: 0.8 },
          attacks: ['slam', 'summon'],
          invulnerable: 1,
          reinforcements: [{ enemyType: 'thug', count: 2, entry: 'any' }],
        },
      ],
      tags: ['boss'],
      hooks: {
        onSpawn: (enemy) => void calls.push(`spawn:${enemy.type}`),
        onStateChanged: (_enemy, from, to) => void calls.push(`state:${from}>${to}`),
        onAttackPhase: (_enemy, attack, phase, interrupted) => void calls.push(`attack:${attack.id}:${phase}${interrupted ? ':interrupted' : ''}`),
        onDamaged: (_enemy, info) => void calls.push(`damaged:${info.amount}`),
        onPhaseChanged: (enemy, phase, index) => {
          calls.push(`phase:${index}:${phase.id}`);
          enemy.setState('Roar');
        },
        onDefeated: (_enemy, info) => void calls.push(`defeated:${info ? info.kind : 'none'}`),
        onDespawn: () => void calls.push('despawn'),
        chooseAttack: (enemy, usable) => {
          if (enemy.memory.hold) return null;
          // The summon first when it is available, else whatever the phase allows.
          return usable.find((a) => a.id === 'summon') ?? usable[0];
        },
        performAttack: (_enemy, attack) => {
          if (attack.kind !== 'special') return undefined;
          specialSteps++;
          return true;
        },
        states: {
          Roar: {
            enter: (enemy) => void (enemy.memory.roared = true),
            update: (enemy) => {
              if (enemy.timeInState >= 0.5) enemy.setState('Chase');
            },
            exit: (_enemy, to) => void calls.push(`roar-exit:${to}`),
          },
        },
      },
    });
    f = createFight({ seed: 3, types: [chief], waves: true });
    const ctx = f.ctx;
    ctx.player.stats.setBase('maxHealth', 100000);
    ctx.player.revive();
    f.place(0, 0, 0);
    // The reinforcements join a running wave.
    f.until(() => f.events('waveStarted').length === 1, 400);
    ctx.services.enemies.knockOutAll();
    const boss = f.spawn('chief', 0, 2.2, { facing: Math.PI, alerted: true, waveId: 'lobby-scouts' });
    expect(calls).toEqual(['state:null>Chase', 'spawn:chief']);
    expect(boss.phase).toBe(0);

    // Phase 1: only the jab, 10 damage.
    f.until(() => f.events('enemyAttackHit').length === 1, 240);
    expect(f.last('enemyAttackHit')!.payload).toMatchObject({ attackId: 'jab', applied: 10 });
    f.until(() => boss.currentAttack === null, 60);
    expect(calls).toEqual(expect.arrayContaining(['attack:jab:windup', 'attack:jab:active', 'attack:jab:recovery', 'attack:jab:none']));
    // chooseAttack may hold the attack back.
    boss.memory.hold = true;
    const jabs = f.events('enemyAttackTelegraphed').length;
    f.ticks(60 * 3);
    expect(f.events('enemyAttackTelegraphed').length).toBe(jabs);
    boss.memory.hold = false;

    // Down to half: the next phase, with its roar state, invulnerability and reinforcements.
    f.until(() => boss.attackPhase === 'windup', 240);
    calls.length = 0;
    const waveBefore = ctx.services.waves.remaining;
    const hit = ctx.damage.deal({ target: boss, attacker: ctx.player, amount: 110, kind: 'melee', stun: 2 });
    expect(hit.applied).toBe(110);
    expect(boss.phase).toBe(1);
    expect(f.last('enemyPhaseChanged')!.payload).toEqual({ enemyId: boss.id, enemyType: 'chief', phase: 1, phaseId: 'furious' });
    expect(calls.slice(0, 4)).toEqual(['damaged:110', 'attack:jab:none:interrupted', 'phase:1:furious', 'state:Attack>Roar']);
    // Not staggered by the hit that changed the phase, even though it carried a stun.
    expect(boss.aiState).toBe('Roar');
    expect(boss.memory.roared).toBe(true);
    expect(boss.stats.attackCooldown).toBe(0.8);
    expect(boss.attackDamage).toBe(20);
    expect(boss.maxHealth).toBe(200);
    expect(ctx.damage.deal({ target: boss, attacker: ctx.player, amount: 50, kind: 'melee' }).cancelReason).toBe('invulnerable');
    expect(f.last('waveReinforcements')!.payload).toEqual({ waveId: 'lobby-scouts', count: 2, sourceId: boss.id });
    expect(ctx.services.waves.remaining).toBe(waveBefore + 2);

    f.until(() => boss.aiState !== 'Roar', 60);
    expect(calls).toContain('roar-exit:Chase');
    expect(boss.timeInState).toBeLessThan(0.1);

    // Phase 2 attacks: the special one runs through performAttack only, then the area slam for 2 x 20.
    // (The boss's attacks cost no tokens; with an empty pool the reinforcements only watch.)
    ctx.services.enemies.tokens.capacity = 0;
    f.clearLog();
    // Only the boss is watched: a wave thug that was already swinging may still land its hit.
    const bossHits = (): { attackId: string; applied: number }[] =>
      f.events('enemyAttackHit').filter((e) => e.payload.enemyId === boss.id).map((e) => e.payload);
    f.until(() => bossHits().length === 1, 400);
    expect(f.events('enemyAttackTelegraphed').filter((e) => e.payload.enemyId === boss.id).map((e) => e.payload.attackId)).toEqual(['summon', 'slam']);
    expect(specialSteps).toBeGreaterThanOrEqual(6);
    expect(bossHits()[0]).toMatchObject({ attackId: 'slam', applied: 40 });
    expect(f.events('playerDamaged').some((e) => e.payload.info.kind === 'area' && e.payload.info.attacker === boss)).toBe(true);

    // Super armour: a light hit does not interrupt the slam's wind-up, a heavy one does.
    f.until(() => boss.currentAttack?.id === 'slam' && boss.attackPhase === 'windup', 400);
    ctx.damage.deal({ target: boss, attacker: ctx.player, amount: 1, kind: 'melee' });
    expect(boss.currentAttack?.id).toBe('slam');
    ctx.damage.deal({ target: boss, attacker: ctx.player, amount: 1, kind: 'heavy' });
    expect(boss.currentAttack).toBeNull();
    expect(boss.aiState).toBe('Stunned');

    calls.length = 0;
    boss.knockOut();
    expect(calls).toContain('defeated:none');
    f.until(() => f.events('enemyDespawned').some((e) => e.payload.enemyId === boss.id), 400);
    expect(calls).toContain('despawn');
  });

  it('steer and canNotice replace movement and perception', () => {
    const runner = enemyType('runner', {
      stats: { detectionRadius: 12, moveSpeed: 3, chaseSpeed: 3, turnSpeed: 10, attackRange: 1 },
      hooks: {
        // Notices only a hero who is sprinting, however near or far he is.
        canNotice: (_enemy, _target, ctx) => ctx.player.controller.isSprinting,
        // Never comes close: runs to a fixed corner while looking at the hero.
        steer: (_enemy, target, out) => {
          out.x = 12;
          out.z = 0;
          out.speed = 3;
          out.direct = true;
          out.faceX = target.position.x;
          out.faceZ = target.position.z;
          return true;
        },
      },
    });
    f = createFight({ seed: 3, types: [runner] });
    const ctx = f.ctx;
    f.place(0, 0, Math.PI / 2);
    const r = f.spawn('runner', 3, 0, { facing: -Math.PI / 2 });
    f.ticks(30);
    expect(r.aiState).toBe('Patrol');
    f.game.scripted.hold('moveForward');
    f.game.scripted.hold('sprint');
    f.ticks(10);
    expect(ctx.player.controller.isSprinting).toBe(true);
    expect(['Alert', 'Chase']).toContain(r.aiState);
    f.game.scripted.releaseAll();
    f.until(() => r.aiState === 'Chase', 60);
    f.ticks(60 * 4);
    expect(r.position.x).toBeCloseTo(12, 0);
    expect(r.position.z).toBeCloseTo(0, 0);
    // Still looking back at the hero (west), not where it ran (east).
    expect(Math.abs(Math.abs(r.facing) - Math.PI / 2)).toBeLessThan(0.3);
    expect(Math.sin(r.facing)).toBeLessThan(0);
  });
});
