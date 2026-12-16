import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { finalDamage } from '../../src/configs/balance';
import { COMBAT_CONFIG } from '../../src/configs/CombatConfig';
import { DamageInterceptorList, DamageSystem, type DamageInfo, type IDamageable, type Team } from '../../src/core/Damage';
import { EventBus } from '../../src/core/EventBus';
import { Rng } from '../../src/core/Rng';
import { createFight, enemyType, type Fight } from './_fight';

// ---- the damage pipeline on its own ------------------------------------------------------------

class Dummy implements IDamageable {
  health = 100;
  readonly interceptors = new DamageInterceptorList();
  readonly taken: DamageInfo[] = [];
  readonly position = { x: 0, z: 0 };
  constructor(
    readonly id: number,
    readonly team: Team,
    x = 0,
    z = 0,
  ) {
    this.position.x = x;
    this.position.z = z;
  }
  get alive(): boolean {
    return this.health > 0;
  }
  get damageInterceptors() {
    return this.interceptors.items;
  }
  applyDamage(info: DamageInfo): boolean {
    const applied = Math.min(this.health, info.amount);
    info.amount = applied;
    this.health -= applied;
    this.taken.push(info);
    return this.health <= 0;
  }
}

describe('damage pipeline', () => {
  let events: EventBus;
  let damage: DamageSystem;
  let hero: Dummy;
  let foe: Dummy;
  let dealt: number;
  let blocked: string[];
  beforeEach(() => {
    events = new EventBus();
    damage = new DamageSystem(events);
    hero = new Dummy(1, 'player', 0, 0);
    foe = new Dummy(2, 'enemy', 0, 2);
    dealt = 0;
    blocked = [];
    events.on('damageDealt', () => dealt++);
    events.on('damageBlocked', (r) => blocked.push(r.cancelReason ?? ''));
  });

  it('one DamageInfo carries amount, kind, source, direction, crit, nonLethal, stun, knock-back and guard break', () => {
    const result = damage.deal({ target: foe, attacker: hero, amount: 30, kind: 'heavy', isCrit: true, stun: 0.9, knockback: 7, guardBreak: true, sourceId: 'heavy' });
    const info = result.info;
    expect(info.amount).toBe(30);
    expect(info.baseAmount).toBe(30);
    expect(info.kind).toBe('heavy');
    expect(info.attacker).toBe(hero);
    expect(info.target).toBe(foe);
    // Direction is derived from the positions: attacker -> target, unit length.
    expect(info.dirX).toBeCloseTo(0);
    expect(info.dirZ).toBeCloseTo(1);
    expect(info.isCrit).toBe(true);
    expect(info.isHeavy).toBe(true);
    expect(info.nonLethal).toBe(true);
    expect(info.stun).toBe(0.9);
    expect(info.knockback).toBe(7);
    expect(info.guardBreak).toBe(true);
    expect(info.sourceId).toBe('heavy');
    expect(result.applied).toBe(30);
    expect(result.defeated).toBe(false);
    expect(foe.health).toBe(70);
    expect(dealt).toBe(1);
  });

  it('a receiver interceptor can cancel (invulnerability): no damage, damageBlocked with the reason', () => {
    let invulnerable = true;
    hero.interceptors.add({ id: 'dash', priority: 100, intercept: (info) => invulnerable && info.cancel('invulnerable') });
    const a = damage.deal({ target: hero, attacker: foe, amount: 12, kind: 'melee' });
    expect(a.cancelled).toBe(true);
    expect(a.cancelReason).toBe('invulnerable');
    expect(a.applied).toBe(0);
    expect(hero.health).toBe(100);
    expect(blocked).toEqual(['invulnerable']);
    invulnerable = false;
    expect(damage.deal({ target: hero, attacker: foe, amount: 12, kind: 'melee' }).applied).toBe(12);
    // The interceptor belongs to the hero: hits on anybody else never see it.
    invulnerable = true;
    expect(damage.deal({ target: foe, attacker: hero, amount: 5, kind: 'melee' }).applied).toBe(5);
  });

  it('a shield absorbs part of a hit, then all of the next one', () => {
    let capacity = 20;
    hero.interceptors.add({
      id: 'shield',
      priority: 80,
      intercept: (info) => {
        capacity -= info.absorb(capacity, 'shield');
      },
    });
    const first = damage.deal({ target: hero, attacker: foe, amount: 12, kind: 'melee' });
    expect(first.cancelled).toBe(true);
    expect(first.cancelReason).toBe('shield');
    expect(first.info.absorbed).toBe(12);
    const second = damage.deal({ target: hero, attacker: foe, amount: 12, kind: 'melee' });
    expect(second.cancelled).toBe(false);
    expect(second.info.absorbed).toBe(8);
    expect(second.applied).toBe(4);
    expect(hero.health).toBe(96);
    expect(capacity).toBe(0);
  });

  it('interceptors reduce the hit; receiver and global ones run as one chain by priority', () => {
    const order: string[] = [];
    damage.addInterceptor({ id: 'global-armour', priority: 20, intercept: (info) => (order.push('global20'), info.scale(0.5)) });
    foe.interceptors.add({ id: 'guard', priority: 60, intercept: () => void order.push('own60') });
    foe.interceptors.add({ id: 'late', priority: 5, intercept: (info) => (order.push('own5'), (info.amount -= 1)) });
    damage.addInterceptor({ id: 'global-first', priority: 100, intercept: () => void order.push('global100') });
    const result = damage.deal({ target: foe, attacker: hero, amount: 30, kind: 'melee' });
    expect(order).toEqual(['global100', 'own60', 'global20', 'own5']);
    expect(result.applied).toBe(14);
    damage.removeInterceptor('global-armour');
    expect(damage.deal({ target: foe, attacker: hero, amount: 30, kind: 'melee' }).applied).toBe(29);
  });

  it('a reflected melee hit comes back to the attacker once, tagged "reflected"', () => {
    foe.interceptors.add({ id: 'mirror', intercept: (info) => info.reflect(0.5) });
    hero.interceptors.add({ id: 'mirror', intercept: (info) => info.reflect() });
    const result = damage.deal({ target: foe, attacker: hero, amount: 40, kind: 'melee', knockback: 3 });
    expect(result.cancelled).toBe(true);
    expect(result.cancelReason).toBe('reflected');
    expect(result.info.reflectedAmount).toBe(20);
    expect(foe.health).toBe(100);
    // The hero's own mirror cannot bounce it again: the returned hit lands.
    expect(hero.health).toBe(80);
    const back = hero.taken[0]!;
    expect(back.hasTag('reflected')).toBe(true);
    expect(back.attacker).toBe(foe);
    expect(back.dirZ).toBeCloseTo(-1);
  });

  it('projectile hits are not returned by the pipeline (the projectile system turns the shot round)', () => {
    hero.interceptors.add({ id: 'mirror', intercept: (info) => info.reflect() });
    const byKind = damage.deal({ target: hero, attacker: foe, amount: 10, kind: 'projectile' });
    const byTag = damage.deal({ target: hero, attacker: foe, amount: 10, kind: 'pulse', tags: ['projectile'] });
    expect(byKind.info.reflected).toBe(true);
    expect(byTag.info.reflected).toBe(true);
    expect(foe.health).toBe(100);
    expect(hero.health).toBe(100);
  });

  it('a target at 0 health is knocked out; further hits are ignored without an event', () => {
    const ko = damage.deal({ target: foe, attacker: hero, amount: 500, kind: 'melee' });
    expect(ko.defeated).toBe(true);
    expect(ko.applied).toBe(100);
    const after = damage.deal({ target: foe, attacker: hero, amount: 10, kind: 'melee' });
    expect(after.cancelled).toBe(true);
    expect(after.cancelReason).toBe('dead');
    expect(blocked).toEqual([]);
    expect(dealt).toBe(1);
  });

  it('DamageInterceptorList keeps priority order, replaces by id and hands out disposers', () => {
    const list = new DamageInterceptorList();
    const off = list.add({ id: 'a', priority: 1, intercept: () => {} });
    list.add({ id: 'b', priority: 9, intercept: () => {} });
    list.add({ id: 'a', priority: 20, intercept: () => {} });
    expect(list.items.map((i) => i.id)).toEqual(['a', 'b']);
    off();
    expect(list.items.map((i) => i.id)).toEqual(['b']);
  });
});

// ---- hero melee through the real game ---------------------------------------------------------------

const BAG = enemyType('bag');
const GUARDED = enemyType('guarded', {
  stats: { maxHealth: 400 },
  guard: { arc: 160, brokenByHeavy: true, breakStun: 1.2 },
  weakPoint: { joint: 'head', damageMultiplier: 2 },
});
const SOFT = enemyType('soft', { stats: { maxHealth: 40, knockbackResistance: 0, flinchDuration: 0.28 } });

describe('PlayerCombat: damage by the TZ formula', () => {
  let f: Fight;
  beforeAll(() => {
    f = createFight({ seed: 11, types: [BAG, GUARDED, SOFT] });
  });
  afterAll(() => f.dispose());
  beforeEach(() => {
    const ctx = f.ctx;
    f.game.scripted.releaseAll();
    ctx.services.enemies.clear();
    ctx.player.revive();
    ctx.player.stats.setLevel(1);
    ctx.player.stats.setBase('critChance', 0);
    ctx.player.visor.setActive(false);
    f.place(0, 0, 0);
    f.ticks(60);
    ctx.player.combat.resetCombo();
    f.clearLog();
  });

  /** Presses the button and steps until the swing has landed (or ended without a hit). */
  const swing = (kind: 'light' | 'heavy'): number | null => {
    const before = f.events('attackHit').length;
    f.game.scripted.press(kind === 'heavy' ? 'attackHeavy' : 'attackLight');
    let started = false;
    f.until(() => {
      const combat = f.ctx.player.combat;
      if (combat.isAttacking) started = true;
      return f.events('attackHit').length > before || (started && !combat.isAttacking);
    }, 120);
    const hit = f.events('attackHit')[before];
    return hit ? hit.payload.result.applied : null;
  };
  const settle = (): void => {
    f.until(() => !f.ctx.player.combat.isAttacking, 120);
    f.ticks(40);
  };

  it('light hit, level 1, no crit, visor off: exactly BaseDamage 15', () => {
    const bag = f.spawn('bag', 0, 1.5);
    expect(swing('light')).toBe(15);
    expect(bag.health).toBe(bag.maxHealth - 15);
    const hit = f.last('attackHit')!.payload;
    expect(hit.attack).toBe('light1');
    expect(hit.result.info.kind).toBe('melee');
    expect(hit.result.info.isCrit).toBe(false);
    expect(hit.result.info.nonLethal).toBe(true);
    expect(hit.result.info.attacker).toBe(f.ctx.player);
    expect(hit.result.info.sourceId).toBe('light1');
  });

  it('level term: x (1 + 0.08 x (Level - 1))', () => {
    f.spawn('bag', 0, 1.5);
    f.ctx.player.stats.setLevel(5);
    expect(swing('light')).toBeCloseTo(15 * (1 + 0.08 * 4), 9);
    expect(swing('light')).toBeCloseTo(19.8, 9);
  });

  it('crit term: x CritMult 1.75, rolled on the seeded RNG', () => {
    f.spawn('bag', 0, 1.5);
    f.ctx.player.stats.setBase('critChance', 1);
    expect(swing('light')).toBeCloseTo(26.25, 9);
    expect(f.last('attackHit')!.payload.result.info.isCrit).toBe(true);

    // With the real 15 % chance the roll is exactly the next value of ctx.rng.
    settle();
    f.ctx.player.stats.setBase('critChance', 0.15);
    for (const seed of [7, 8, 9, 10, 12, 13]) {
      f.ctx.rng.reseed(seed);
      const expectedCrit = new Rng(seed).next() < 0.15;
      const applied = swing('light');
      expect(f.last('attackHit')!.payload.result.info.isCrit).toBe(expectedCrit);
      expect(applied).toBeCloseTo(expectedCrit ? 26.25 : 15, 9);
      settle();
    }
  });

  it('visor term: x (1 + VisorBonus 0.25) while the visor is on', () => {
    f.spawn('bag', 0, 1.5);
    expect(f.ctx.player.visor.setActive(true)).toBe(true);
    expect(swing('light')).toBeCloseTo(18.75, 9);
    f.ctx.player.visor.setActive(false);
    settle();
    expect(swing('light')).toBe(15);
  });

  it('all terms together, for every attack of the table', () => {
    const ctx = f.ctx;
    f.spawn('bag', 0, 1.5);
    ctx.player.stats.setLevel(7);
    ctx.player.stats.setBase('critChance', 1);
    ctx.player.visor.setActive(true);
    const expected = (scale: number): number => 15 * scale * (1 + 0.08 * 6) * 1.75 * 1.25;
    // The same number through the balance module, which is what the code must use.
    expect(finalDamage({ baseDamage: 15 * 2.2, level: 7, isCrit: true, critMultiplier: 1.75, isVisorActive: true, visorDamageBonus: 0.25 })).toBeCloseTo(expected(2.2), 9);

    expect(swing('heavy')).toBeCloseTo(expected(2.2), 9);
    expect(f.last('attackHit')!.payload.result.info.kind).toBe('heavy');
    settle();
    const hits: Array<[string, number]> = [];
    for (let i = 0; i < 3; i++) {
      const applied = swing('light');
      hits.push([f.last('attackHit')!.payload.attack, applied ?? -1]);
    }
    expect(hits.map((h) => h[0])).toEqual(['light1', 'light2', 'light3']);
    expect(hits[0]![1]).toBeCloseTo(expected(1), 9);
    expect(hits[1]![1]).toBeCloseTo(expected(1), 9);
    expect(hits[2]![1]).toBeCloseTo(expected(COMBAT_CONFIG.attacks.light3.damageScale), 9);
    expect(COMBAT_CONFIG.attacks.light3.damageScale).toBe(1.3);
  });

  it('the last hit is capped at the health left and knocks the enemy out (non-lethal)', () => {
    const soft = f.spawn('soft', 0, 1.5);
    expect(swing('light')).toBe(15);
    expect(swing('light')).toBe(15);
    expect(swing('light')).toBe(10);
    expect(soft.health).toBe(0);
    expect(soft.knockedOut).toBe(true);
    expect(soft.alive).toBe(false);
    expect(soft.aiState).toBe('Downed');
    const defeated = f.events('enemyDefeated');
    expect(defeated).toHaveLength(1);
    expect(defeated[0]!.payload).toMatchObject({ enemyType: 'soft', comboCount: 3, isNonLethal: true, enemyId: soft.id, sourceId: 'light3' });
  });
});

describe('PlayerCombat: combo, buffering, cancel windows, lock-on, hit-stop', () => {
  let f: Fight;
  beforeEach(() => {
    f = createFight({ seed: 5, types: [BAG, GUARDED, SOFT] });
    f.ctx.player.stats.setBase('critChance', 0);
    f.place(0, 0, 0);
    f.clearLog();
  });
  afterEach(() => f.dispose());

  it('three buffered presses give the 3-hit combo; each hit raises the counter', () => {
    f.spawn('bag', 0, 1.5);
    const s = f.game.scripted;
    s.press('attackLight');
    f.ticks(4);
    expect(f.ctx.player.combat.currentAttack).toBe('light1');
    expect(f.ctx.player.combat.phase).toBe('windup');
    // Pressed during the wind-up: remembered, and used the moment the cancel window opens.
    s.press('attackLight');
    f.until(() => f.ctx.player.combat.currentAttack === 'light2', 60);
    f.ticks(4);
    s.press('attackLight');
    f.until(() => f.events('attackHit').length === 3, 120);

    const started = f.events('attackStarted');
    expect(started.map((e) => e.payload.attack)).toEqual(['light1', 'light2', 'light3']);
    const first = COMBAT_CONFIG.attacks.light1;
    const gap = (started[1]!.tick - started[0]!.tick) / 60;
    // Later than the cancel window (plus the hit-stop), sooner than the full animation.
    expect(gap).toBeGreaterThanOrEqual(first.comboFrom);
    expect(gap).toBeLessThan(first.duration + first.hitStop);
    expect(f.events('comboChanged').map((e) => e.payload.count)).toEqual([1, 2, 3]);
    expect(f.ctx.player.combat.comboCount).toBe(3);
  });

  it('a press older than the input buffer is forgotten', () => {
    f.spawn('bag', 0, 1.5);
    const s = f.game.scripted;
    s.press('attackHeavy');
    f.ticks(2);
    expect(f.ctx.player.combat.currentAttack).toBe('heavy');
    // The heavy's cancel window opens at 0.72 s; a press 0.03 s in is more than 0.3 s too early.
    s.press('attackLight');
    f.until(() => !f.ctx.player.combat.isAttacking, 120);
    f.ticks(30);
    expect(f.events('attackStarted').map((e) => e.payload.attack)).toEqual(['heavy']);
  });

  it('the light chain restarts after a pause longer than the chain grace', () => {
    f.spawn('bag', 0, 1.5);
    const s = f.game.scripted;
    s.press('attackLight');
    f.until(() => !f.ctx.player.combat.isAttacking, 60);
    f.ticks(Math.ceil((COMBAT_CONFIG.chainGrace + 0.1) * 60));
    s.press('attackLight');
    f.ticks(3);
    expect(f.events('attackStarted').map((e) => e.payload.attack)).toEqual(['light1', 'light1']);
  });

  it('the combo resets comboResetTime (3.5 s) after the last hit', () => {
    f.spawn('bag', 0, 1.5);
    f.game.scripted.press('attackLight');
    f.until(() => f.events('attackHit').length === 1, 60);
    const hitTick = f.last('attackHit')!.tick;
    expect(f.ctx.player.combat.comboCount).toBe(1);
    expect(f.ctx.player.combat.comboTimeLeft).toBeCloseTo(3.5, 1);
    f.ticks(200);
    expect(f.ctx.player.combat.comboCount).toBe(1);
    f.ticks(15);
    expect(f.ctx.player.combat.comboCount).toBe(0);
    const reset = f.last('comboChanged')!;
    expect(reset.payload).toMatchObject({ count: 0, previous: 1, reason: 'timeout' });
    expect((reset.tick - hitTick) / 60).toBeCloseTo(3.5, 1);
  });

  it('the combo resets when the hero is hurt, and the swing in progress is lost', () => {
    const ctx = f.ctx;
    f.spawn('bag', 0, 1.5);
    f.game.scripted.press('attackLight');
    f.until(() => f.events('attackHit').length === 1, 60);
    f.until(() => !ctx.player.combat.isAttacking, 60);
    f.game.scripted.press('attackHeavy');
    f.ticks(5);
    expect(ctx.player.combat.currentAttack).toBe('heavy');
    ctx.damage.deal({ target: ctx.player, amount: 5, kind: 'script' });
    expect(ctx.player.combat.comboCount).toBe(0);
    expect(f.last('comboChanged')!.payload.reason).toBe('hurt');
    expect(ctx.player.combat.isAttacking).toBe(false);
    expect(ctx.player.currentAction).toBe('hit');
  });

  it('heavy: slower, knocks back, stuns and is the only hit that breaks a guard', () => {
    const ctx = f.ctx;
    const heavy = COMBAT_CONFIG.attacks.heavy;
    const light = COMBAT_CONFIG.attacks.light1;
    expect(heavy.hitTime).toBeGreaterThan(light.hitTime * 3);
    expect(heavy.knockback).toBeGreaterThan(light.knockback * 2);
    expect(heavy.guardBreak).toBe(true);
    expect(light.guardBreak).toBe(false);

    // The guarded enemy faces the hero (yaw pi looks down -Z).
    const g = f.spawn('guarded', 0, 1.5, { facing: Math.PI });
    expect(g.isGuarding).toBe(true);
    f.game.scripted.press('attackLight');
    f.until(() => f.events('attackHit').length === 1, 60);
    const blocked = f.last('attackHit')!.payload.result;
    expect(blocked.cancelled).toBe(true);
    expect(blocked.cancelReason).toBe('guard');
    expect(g.health).toBe(g.maxHealth);
    // A blocked hit is not a combo hit.
    expect(ctx.player.combat.comboCount).toBe(0);

    f.until(() => !ctx.player.combat.isAttacking, 60);
    f.ticks(40);
    f.game.scripted.press('attackHeavy');
    f.until(() => f.events('attackHit').length === 2, 90);
    const broke = f.last('attackHit')!;
    expect(broke.payload.result.cancelled).toBe(false);
    expect(broke.payload.result.applied).toBeCloseTo(33, 9);
    expect((broke.tick - f.last('attackStarted')!.tick) / 60).toBeCloseTo(heavy.hitTime, 1);
    expect(g.isGuarding).toBe(false);
    expect(g.aiState).toBe('Stunned');
    // Guard down and stunned: the weak point is open, the next hit counts double.
    f.until(() => !ctx.player.combat.isAttacking, 90);
    f.game.scripted.press('attackLight');
    f.until(() => f.events('attackHit').length === 3, 60);
    const weak = f.last('attackHit')!.payload.result;
    expect(weak.info.weakPoint).toBe(true);
    expect(weak.applied).toBeCloseTo(30, 9);
  });

  it('heavy knock-back pushes a light enemy away; the hit-stop freezes the swing', () => {
    const ctx = f.ctx;
    const soft = f.spawn('soft', 0, 1.5);
    const z0 = soft.position.z;
    f.game.scripted.press('attackHeavy');
    f.until(() => f.events('attackHit').length === 1, 90);
    expect(ctx.player.combat.hitStopLeft).toBeCloseTo(COMBAT_CONFIG.attacks.heavy.hitStop, 9);
    expect(ctx.player.combat.phase).toBe('active');
    f.ticks(3);
    // Still frozen on the impact frame.
    expect(ctx.player.combat.hitStopLeft).toBeGreaterThan(0);
    expect(ctx.player.combat.phase).toBe('active');
    f.ticks(30);
    expect(soft.position.z - z0).toBeGreaterThan(0.6);
    expect(soft.aiState).toBe('Stunned');
  });

  it('soft lock: picks the enemy in front, turns to it and lunges into reach', () => {
    const ctx = f.ctx;
    // One a little off the facing and out of reach without the lunge, one closer but behind.
    const front = f.spawn('bag', 1.2, 3.2);
    f.spawn('bag', 0, -2.2);
    f.game.scripted.press('attackLight');
    f.ticks(2);
    expect(ctx.player.combat.target).toBe(front);
    expect(f.last('attackStarted')!.payload.targetId).toBe(front.id);
    f.until(() => f.events('attackHit').length === 1, 60);
    expect(f.last('attackHit')!.payload.result.info.target).toBe(front);
    // He moved towards the target and looks at it.
    expect(ctx.player.position.z).toBeGreaterThan(0.8);
    const wanted = Math.atan2(front.position.x - ctx.player.position.x, front.position.z - ctx.player.position.z);
    expect(Math.abs(ctx.player.facing - wanted)).toBeLessThan(0.15);
    // Only the swept arc hits: the one behind is untouched.
    expect(f.events('attackHit')).toHaveLength(1);
  });

  it('the arc sweep tests capsules: one swing hits everyone inside the arc once, nobody outside it', () => {
    const a = f.spawn('bag', -0.6, 1.5);
    const b = f.spawn('bag', 0.6, 1.5);
    const behind = f.spawn('bag', 0, -1.6);
    const far = f.spawn('bag', 0, 4.6);
    f.game.scripted.press('attackLight');
    f.until(() => !f.ctx.player.combat.isAttacking, 60);
    const targets = f.events('attackHit').map((e) => e.payload.result.info.target.id).sort();
    expect(targets).toEqual([a.id, b.id].sort());
    expect(behind.health).toBe(behind.maxHealth);
    expect(far.health).toBe(far.maxHealth);
    expect(f.ctx.player.combat.comboCount).toBe(2);
  });

  it('a dash cancels the wind-up; nothing is hit', () => {
    const ctx = f.ctx;
    const bag = f.spawn('bag', 0, 1.5);
    f.game.scripted.press('attackHeavy');
    f.ticks(6);
    expect(ctx.player.combat.phase).toBe('windup');
    f.game.scripted.press('dash');
    f.ticks(2);
    expect(ctx.player.combat.isAttacking).toBe(false);
    expect(ctx.player.controller.isDashing).toBe(true);
    f.ticks(60);
    expect(bag.health).toBe(bag.maxHealth);
    expect(f.events('attackHit')).toHaveLength(0);
  });

  it('startAttack / setEnabled / cancel work without the button', () => {
    const combat = f.ctx.player.combat;
    f.spawn('bag', 0, 1.5);
    combat.setEnabled('cutscene', false);
    expect(combat.startAttack('light')).toBe(false);
    f.game.scripted.press('attackLight');
    f.ticks(5);
    expect(combat.isAttacking).toBe(false);
    combat.setEnabled('cutscene', true);
    expect(combat.startAttack('heavy')).toBe(true);
    expect(combat.currentAttack).toBe('heavy');
    combat.cancel();
    expect(combat.isAttacking).toBe(false);
    expect(f.ctx.player.controller.movementLocked).toBe(false);
  });

  it('combat reports through events only: it never touches the score manager', () => {
    const source = readFileSync(new URL('../../src/player/PlayerCombat.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/services\.score|ScoreManager|addXp|addScore/);
    expect(source).toMatch(/emit\('enemyDefeated'/);
  });
});

describe('hero health: hurt reaction, mercy window, knock-out', () => {
  let f: Fight;
  beforeEach(() => {
    f = createFight({ seed: 5 });
    f.place(0, 0, 0);
    f.clearLog();
  });
  afterEach(() => f.dispose());

  it('a hit staggers, then a short mercy invulnerability protects from the next one', () => {
    const ctx = f.ctx;
    const balance = ctx.config.balance;
    const first = ctx.damage.deal({ target: ctx.player, amount: 12, kind: 'melee' });
    expect(first.applied).toBe(12);
    expect(ctx.player.stats.health).toBe(88);
    expect(ctx.player.currentAction).toBe('hit');
    expect(ctx.player.controller.isInvulnerable).toBe(true);
    const second = ctx.damage.deal({ target: ctx.player, amount: 12, kind: 'melee' });
    expect(second.cancelled).toBe(true);
    expect(second.cancelReason).toBe('invulnerable');
    f.ticks(Math.ceil(balance.playerMercyInvulnerability * 60) + 2);
    expect(ctx.player.controller.isInvulnerable).toBe(false);
    expect(ctx.damage.deal({ target: ctx.player, amount: 12, kind: 'melee' }).applied).toBe(12);
    expect(f.events('playerDamaged')).toHaveLength(2);
  });

  it('health 0: knocked out, then GameOver after the delay; Restart gives a fresh floor and hero', () => {
    const ctx = f.ctx;
    f.spawn('thug', 3, 3);
    ctx.run.score = 500;
    const ko = ctx.damage.deal({ target: ctx.player, amount: 999, kind: 'melee' });
    expect(ko.defeated).toBe(true);
    expect(ctx.player.isDefeated).toBe(true);
    expect(ctx.player.alive).toBe(false);
    expect(f.events('playerDefeated')).toHaveLength(1);
    expect(ctx.services.flow.phase).toBe('defeated');
    expect(ctx.state.current).toBe('ActionMode');
    f.ticks(Math.round(ctx.config.balance.gameOverDelay * 60) - 5);
    expect(ctx.state.current).toBe('ActionMode');
    f.ticks(10);
    expect(ctx.state.current).toBe('GameOver');
    const change = f.last('gameStateChanged')!.payload;
    expect(change.payload).toMatchObject({ floorId: 'lobby' });
    expect((change.payload as { stats: { damageTaken: number } }).stats.damageTaken).toBe(100);
    // Nothing simulates on the game-over screen.
    expect(f.game.simulate(1)).toBe(0);

    ctx.services.flow.restartFloor();
    expect(ctx.state.current).toBe('ActionMode');
    expect(ctx.services.flow.phase).toBe('fighting');
    expect(ctx.player.isDefeated).toBe(false);
    expect(ctx.player.stats.health).toBe(100);
    expect(ctx.services.enemies.enemies).toHaveLength(0);
    // The score earned on the failed attempt is taken back.
    expect(ctx.run.score).toBe(0);
    const spawn = ctx.level!.def.playerSpawn;
    expect(ctx.player.position).toEqual({ x: spawn.x, z: spawn.z });
    expect(f.game.simulate(0.5)).toBe(30);
  });

  it('respawn hook: stands the hero up at the respawn point without rebuilding the floor', () => {
    const ctx = f.ctx;
    const level = ctx.level;
    const thug = f.spawn('thug', 10, 0);
    ctx.damage.deal({ target: ctx.player, amount: 999, kind: 'melee' });
    f.ticks(20);
    ctx.services.flow.respawn();
    expect(ctx.level).toBe(level);
    expect(ctx.player.isDefeated).toBe(false);
    expect(ctx.player.stats.health).toBe(100);
    expect(ctx.player.position).toEqual({ x: 0, z: 2 });
    expect(ctx.player.controller.isInvulnerable).toBe(true);
    expect(ctx.services.flow.phase).toBe('fighting');
    expect(f.events('playerRespawned')).toHaveLength(1);
    expect(ctx.services.enemies.getById(thug.id)).toBe(thug);
    f.ticks(200);
    expect(ctx.state.current).toBe('ActionMode');
  });
});
