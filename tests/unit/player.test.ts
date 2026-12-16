import { beforeEach, describe, expect, it } from 'vitest';
import { GAME_BALANCE } from '../../src/configs/GameBalanceConfig';
import { PLAYER_CONFIG } from '../../src/configs/PlayerConfig';
import { totalXpForLevel } from '../../src/configs/balance';
import { DamageSystem, type DamageInfo, type Damageable } from '../../src/core/Damage';
import { EventBus } from '../../src/core/EventBus';
import '../../src/core/events';
import { InputManager } from '../../src/core/Input';
import { ScriptedSource } from '../../src/core/input/ScriptedSource';
import { FIXED_DT } from '../../src/core/Loop';
import { CollisionLayer, CollisionWorld, type CircleBody } from '../../src/level/CollisionWorld';
import { Inventory } from '../../src/player/Inventory';
import { PlayerController } from '../../src/player/PlayerController';
import { PlayerStats } from '../../src/player/PlayerStats';

describe('PlayerStats: modifier pipeline', () => {
  let bus: EventBus;
  let stats: PlayerStats;
  beforeEach(() => {
    bus = new EventBus();
    stats = new PlayerStats(bus);
  });

  it('starts from PlayerConfig', () => {
    expect(stats.get('moveSpeed')).toBe(6.5);
    expect(stats.get('sprintMultiplier')).toBe(1.45);
    expect(stats.get('dashSpeed')).toBe(18);
    expect(stats.get('dashDuration')).toBe(0.22);
    expect(stats.get('dashCooldown')).toBe(1.2);
    expect(stats.get('staminaRegenRate')).toBe(15);
    expect(stats.get('visorDrainRate')).toBe(8.5);
    expect(stats.get('visorRegenRate')).toBe(5);
    expect(stats.get('baseAttackDamage')).toBe(15);
    expect(stats.get('critChance')).toBe(0.15);
    expect(stats.get('critMultiplier')).toBe(1.75);
    expect(stats.get('comboResetTime')).toBe(3.5);
    expect(stats.get('sprintStaminaDrain')).toBe(20);
    expect(stats.get('dashStaminaCost')).toBe(25);
    expect(stats.health).toBe(100);
    expect(stats.stamina).toBe(100);
    expect(stats.visorEnergy).toBe(100);
    expect(stats.level).toBe(1);
    expect(stats.isVisorActive).toBe(false);
    expect(stats.config).toBe(PLAYER_CONFIG);
  });

  it('value = (base + adds) x muls, then an optional set', () => {
    stats.addModifier({ id: 'a', stat: 'moveSpeed', op: 'add', value: 1.5 });
    expect(stats.get('moveSpeed')).toBe(8);
    stats.addModifier({ id: 'b', stat: 'moveSpeed', op: 'mul', value: 1.5 });
    stats.addModifier({ id: 'c', stat: 'moveSpeed', op: 'mul', value: 2 });
    expect(stats.get('moveSpeed')).toBe(24);
    const offSet = stats.addModifier({ id: 'root', stat: 'moveSpeed', op: 'set', value: 0 });
    expect(stats.get('moveSpeed')).toBe(0);
    offSet();
    expect(stats.get('moveSpeed')).toBe(24);
    // Same id replaces.
    stats.addModifier({ id: 'a', stat: 'moveSpeed', op: 'add', value: -0.5 });
    expect(stats.get('moveSpeed')).toBe(18);
    expect(stats.getBase('moveSpeed')).toBe(6.5);
    expect(stats.get('dashSpeed')).toBe(18);
  });

  it('timed modifiers expire, sources are removed in bulk', () => {
    stats.addModifier({ id: 'coffee', stat: 'staminaRegenRate', op: 'mul', value: 2, duration: 0.5, source: 'gadget:coffee' });
    stats.addModifiers([
      { id: 'u1', stat: 'maxHealth', op: 'add', value: 20, source: 'upgrade:tough' },
      { id: 'u2', stat: 'critChance', op: 'add', value: 0.05, source: 'upgrade:tough' },
    ]);
    expect(stats.get('staminaRegenRate')).toBe(30);
    expect(stats.modifierTimeLeft('coffee')).toBe(0.5);
    expect(stats.modifierTimeLeft('u1')).toBe(Infinity);
    for (let i = 0; i < 29; i++) stats.update(FIXED_DT);
    expect(stats.hasModifier('coffee')).toBe(true);
    stats.update(FIXED_DT);
    expect(stats.hasModifier('coffee')).toBe(false);
    expect(stats.get('staminaRegenRate')).toBe(15);
    expect(stats.maxHealth).toBe(120);
    expect(stats.removeModifiersBySource('upgrade:tough')).toBe(2);
    expect(stats.maxHealth).toBe(100);
    expect(stats.get('critChance')).toBe(0.15);
    expect(stats.listModifiers()).toHaveLength(0);
  });

  it('publishes statsChanged at most once per update and clamps to a lowered maximum', () => {
    let events = 0;
    let last = { health: -1, maxHealth: -1 };
    bus.on('statsChanged', (s) => {
      events++;
      last = { health: s.health, maxHealth: s.maxHealth };
    });
    stats.update(FIXED_DT);
    expect(events).toBe(1);
    stats.update(FIXED_DT);
    expect(events).toBe(1);
    const off = stats.addModifier({ id: 'big', stat: 'maxHealth', op: 'add', value: 50 });
    stats.heal(999);
    stats.drainStamina(10);
    stats.damage(5);
    stats.update(FIXED_DT);
    expect(events).toBe(2);
    expect(last).toEqual({ health: 145, maxHealth: 150 });
    off();
    stats.update(FIXED_DT);
    expect(last).toEqual({ health: 100, maxHealth: 100 });
  });

  it('resources: spend only when affordable, never negative, never above the maximum', () => {
    expect(stats.spendStamina(25)).toBe(true);
    expect(stats.stamina).toBe(75);
    expect(stats.spendStamina(80)).toBe(false);
    expect(stats.drainStamina(500)).toBe(75);
    expect(stats.stamina).toBe(0);
    stats.restoreStamina(1000);
    expect(stats.stamina).toBe(100);
    expect(stats.spendVisorEnergy(10)).toBe(true);
    expect(stats.drainVisorEnergy(1000)).toBe(90);
    stats.restoreVisorEnergy(5);
    expect(stats.visorEnergy).toBe(5);
    expect(stats.damage(30)).toBe(30);
    expect(stats.heal(10)).toBe(10);
    expect(stats.damage(1000)).toBe(80);
    expect(stats.alive).toBe(false);
    expect(stats.damage(5)).toBe(0);
    stats.refill();
    expect(stats.alive).toBe(true);
    expect(stats.snapshot()).toMatchObject({ health: 100, stamina: 100, visorEnergy: 100, alive: true });
  });

  it('XP and levels follow the curve and publish events', () => {
    const ups: number[] = [];
    const gains: number[] = [];
    bus.on('playerLevelUp', (e) => ups.push(e.level));
    bus.on('xpGained', (e) => gains.push(e.amount));
    stats.addXp(99, 'test');
    expect(stats.level).toBe(1);
    expect(stats.xpIntoLevel).toBe(99);
    expect(stats.xpForNextLevel).toBe(100);
    stats.addXp(1 + 273 + 10, 'test');
    expect(stats.level).toBe(3);
    expect(stats.xpIntoLevel).toBe(10);
    expect(ups).toEqual([2, 3]);
    stats.addModifier({ id: 'xp', stat: 'xpGainMultiplier', op: 'mul', value: 2 });
    expect(stats.addXp(50, 'test')).toBe(100);
    expect(stats.addXp(50, 'test', true)).toBe(50);
    expect(gains).toEqual([99, 284, 100, 50]);
    stats.setLevel(100);
    expect(stats.level).toBe(100);
    expect(stats.totalXp).toBe(totalXpForLevel(100));
    expect(stats.xpForNextLevel).toBe(0);
    stats.addXp(1e7, 'test');
    expect(stats.level).toBe(100);
    expect(ups).toEqual([2, 3]);
  });
});

describe('Inventory', () => {
  it('counts, caps and publishes changes', () => {
    const bus = new EventBus();
    const inv = new Inventory(bus);
    const log: string[] = [];
    bus.on('inventoryChanged', (e) => log.push(`${e.itemId}:${e.count}:${e.delta}`));
    expect(inv.count('coffee')).toBe(0);
    expect(inv.capOf('coffee')).toBe(Infinity);
    inv.setCap('coffee', 3);
    expect(inv.add('coffee', 2)).toBe(2);
    expect(inv.add('coffee', 5)).toBe(1);
    expect(inv.add('coffee', 1)).toBe(0);
    expect(inv.has('coffee', 3)).toBe(true);
    expect(inv.remove('coffee', 4)).toBe(false);
    expect(inv.remove('coffee', 2)).toBe(true);
    expect(inv.count('coffee')).toBe(1);
    expect(log).toEqual(['coffee:2:2', 'coffee:3:1', 'coffee:1:-2']);
    expect(inv.toJSON()).toEqual({ coffee: 1 });
    inv.restore({ key: 2 });
    expect(inv.count('coffee')).toBe(0);
    expect(inv.count('key')).toBe(2);
  });
});

describe('PlayerController: movement, sprint, dash, stamina', () => {
  let bus: EventBus;
  let stats: PlayerStats;
  let input: InputManager;
  let script: ScriptedSource;
  let world: CollisionWorld;
  let body: CircleBody;
  let ctrl: PlayerController;

  const step = (seconds: number, yaw = 0): void => {
    const n = Math.round(seconds / FIXED_DT);
    for (let i = 0; i < n; i++) {
      input.update(FIXED_DT);
      ctrl.fixedUpdate(FIXED_DT, input, yaw);
      stats.update(FIXED_DT);
    }
  };

  beforeEach(() => {
    bus = new EventBus();
    stats = new PlayerStats(bus);
    input = new InputManager(bus);
    script = new ScriptedSource();
    input.addSource(script);
    world = new CollisionWorld();
    body = world.addBody({ x: 0, z: 0, radius: GAME_BALANCE.playerRadius, collidesWith: CollisionLayer.Move | CollisionLayer.PlayerBlock });
    ctrl = new PlayerController(stats, GAME_BALANCE, bus);
    ctrl.attach(world, body);
    ctrl.facing = 0;
  });

  it('runs at moveSpeed 6.5 m/s, camera-relative', () => {
    script.hold('moveForward');
    step(1);
    expect(ctrl.speed).toBeCloseTo(6.5, 6);
    expect(ctrl.moveState).toBe('run');
    expect(body.x).toBeCloseTo(0, 6);
    // 6.5 m/s minus the short acceleration ramp (60 m/s^2).
    expect(body.z).toBeGreaterThan(6.0);
    expect(body.z).toBeLessThan(6.5);
    expect(ctrl.facing).toBeCloseTo(0, 6);
    const z = body.z;
    step(1);
    expect(body.z - z).toBeCloseTo(6.5, 6);
    script.release('moveForward');
    step(0.5);
    expect(ctrl.speed).toBe(0);
    expect(ctrl.moveState).toBe('idle');

    // Camera looking east: "forward" is +X, "right" is +Z.
    const x = body.x;
    const z2 = body.z;
    script.hold('moveForward');
    step(1, Math.PI / 2);
    expect(body.x - x).toBeGreaterThan(6);
    expect(body.z - z2).toBeCloseTo(0, 6);
    expect(ctrl.facing).toBeCloseTo(Math.PI / 2, 6);
    expect(stats.stamina).toBe(100);
  });

  it('sprint: x1.45 speed, drains 20 stamina per second, regenerates 15 per second afterwards', () => {
    script.hold('moveForward');
    script.hold('sprint');
    step(1);
    expect(ctrl.isSprinting).toBe(true);
    expect(ctrl.moveState).toBe('sprint');
    expect(ctrl.speed).toBeCloseTo(6.5 * 1.45, 6);
    expect(stats.stamina).toBeCloseTo(80, 6);
    step(1);
    expect(stats.stamina).toBeCloseTo(60, 6);
    script.release('sprint');
    step(1);
    expect(ctrl.isSprinting).toBe(false);
    expect(ctrl.speed).toBeCloseTo(6.5, 6);
    expect(stats.stamina).toBeCloseTo(75, 6);
    script.release('moveForward');
    step(2);
    expect(stats.stamina).toBe(100);
  });

  it('sprint needs stamina > 5 and does not flicker at the limit', () => {
    const changes: boolean[] = [];
    bus.on('playerSprintChanged', (e) => changes.push(e.sprinting));
    script.hold('moveForward');
    script.hold('sprint');
    // 95 stamina above the threshold at 20 per second = 4.75 s of sprinting.
    step(4.7);
    expect(ctrl.isSprinting).toBe(true);
    step(0.1);
    expect(ctrl.isSprinting).toBe(false);
    expect(stats.stamina).toBeLessThanOrEqual(5 + 15 * 0.1);
    expect(stats.stamina).toBeGreaterThan(4.5);
    // Key still held: stays off until 20, then resumes.
    step(0.5);
    expect(ctrl.isSprinting).toBe(false);
    step(0.6);
    expect(ctrl.isSprinting).toBe(true);
    expect(changes).toEqual([true, false, true]);
    // Re-pressing the key restarts the sprint as soon as stamina > 5.
    stats.drainStamina(1000);
    stats.restoreStamina(6);
    step(FIXED_DT);
    script.release('sprint');
    step(FIXED_DT);
    stats.drainStamina(1000);
    stats.restoreStamina(8);
    script.hold('sprint');
    step(FIXED_DT);
    expect(ctrl.isSprinting).toBe(true);
  });

  it('holding sprint while standing still neither sprints nor blocks regeneration', () => {
    stats.drainStamina(50);
    script.hold('sprint');
    step(1);
    expect(ctrl.isSprinting).toBe(false);
    expect(stats.stamina).toBeCloseTo(65, 6);
  });

  it('dash: costs 25 stamina, 18 m/s for 0.22 s = 3.96 m, then a 1.2 s cooldown', () => {
    const dashes: number[] = [];
    bus.on('playerDashed', (e) => dashes.push(e.dirZ));
    expect(ctrl.canDash).toBe(true);
    script.press('dash');
    step(FIXED_DT);
    expect(ctrl.isDashing).toBe(true);
    expect(ctrl.moveState).toBe('dash');
    expect(stats.stamina).toBe(75);
    expect(ctrl.isInvulnerable).toBe(true);
    expect(ctrl.speed).toBeCloseTo(18, 6);
    let guard = 0;
    while (ctrl.isDashing && guard++ < 100) step(FIXED_DT);
    // Standing still, the dash goes along the facing (+Z) and covers exactly speed x duration.
    expect(body.z).toBeCloseTo(18 * 0.22, 6);
    expect(guard).toBe(Math.ceil(0.22 / FIXED_DT) - 1);
    expect(dashes).toEqual([1]);
    expect(ctrl.canDash).toBe(false);
    expect(ctrl.dashCooldownLeft).toBeGreaterThan(0.9);

    // During the cooldown a press does nothing.
    const before = stats.stamina;
    script.press('dash');
    step(0.2);
    expect(ctrl.isDashing).toBe(false);
    expect(stats.stamina).toBeGreaterThanOrEqual(before);
    // 1.2 s after the first dash started it is available again.
    step(1.2 - 0.2 - 14 * FIXED_DT + 2 * FIXED_DT);
    expect(ctrl.dashCooldownLeft).toBe(0);
    const s = stats.stamina;
    script.press('dash');
    step(FIXED_DT);
    expect(ctrl.isDashing).toBe(true);
    expect(stats.stamina).toBeCloseTo(s - 25, 6);
    expect(dashes).toHaveLength(2);
  });

  it('dash needs at least 25 stamina', () => {
    stats.drainStamina(100 - 24.9);
    script.press('dash');
    step(FIXED_DT);
    expect(ctrl.isDashing).toBe(false);
    expect(stats.stamina).toBeGreaterThanOrEqual(24.9);
    ctrl.reset();
    stats.drainStamina(1000);
    stats.restoreStamina(25);
    script.press('dash');
    step(FIXED_DT);
    expect(ctrl.isDashing).toBe(true);
    expect(stats.stamina).toBeCloseTo(0, 6);
  });

  it('dashes in the move direction and does not regenerate stamina while dashing', () => {
    script.hold('moveLeft');
    step(0.3);
    const x = body.x;
    expect(x).toBeGreaterThan(0);
    script.press('dash');
    step(FIXED_DT);
    expect(stats.stamina).toBe(75);
    step(0.1);
    expect(stats.stamina).toBe(75);
    expect(ctrl.isDashing).toBe(true);
    expect(body.x - x).toBeGreaterThan(1.5);
    expect(ctrl.facing).toBeCloseTo(Math.PI / 2, 6);
  });

  it('is stopped by walls and slides along them', () => {
    world.addBox({ x: 0, z: 5, w: 20, d: 1 });
    script.hold('moveForward');
    step(3);
    expect(body.z).toBeCloseTo(4.5 - GAME_BALANCE.playerRadius, 3);
    expect(ctrl.touchingWall).toBe(true);
    expect(ctrl.speed).toBeLessThan(0.01);
    // Diagonal input into the wall: no penetration, but motion along it.
    script.hold('moveRight');
    const x = body.x;
    step(1);
    expect(body.z).toBeLessThanOrEqual(4.5 - GAME_BALANCE.playerRadius + 1e-3);
    expect(Math.abs(body.x - x)).toBeGreaterThan(3);
    // A dash cannot tunnel through either.
    script.releaseAll();
    ctrl.reset();
    ctrl.facing = 0;
    script.press('dash');
    step(0.4);
    expect(body.z).toBeLessThanOrEqual(4.5 - GAME_BALANCE.playerRadius + 1e-3);
  });

  it('movement locks, impulses and invulnerability are controlled from outside', () => {
    ctrl.setMovementLocked('attack', true);
    script.hold('moveForward');
    script.press('dash');
    step(0.5);
    expect(body.z).toBe(0);
    expect(ctrl.moveState).toBe('locked');
    expect(ctrl.canDash).toBe(false);
    ctrl.addImpulse(0, 4, 0.5);
    step(0.5);
    expect(body.z).toBeCloseTo(2, 6);
    ctrl.setMovementLocked('attack', false);
    step(0.5);
    expect(body.z).toBeGreaterThan(4);
    ctrl.setInvulnerable(1);
    step(0.5);
    expect(ctrl.isInvulnerable).toBe(true);
    step(0.6);
    expect(ctrl.isInvulnerable).toBe(false);
    ctrl.faceTowards(Math.PI, true);
    expect(ctrl.facing).toBeCloseTo(Math.PI, 9);
    ctrl.dashEnabled = false;
    script.releaseAll();
    script.press('dash');
    step(FIXED_DT);
    expect(ctrl.isDashing).toBe(false);
  });
});

describe('DamageSystem', () => {
  class Dummy implements Damageable {
    health = 50;
    hits: DamageInfo[] = [];
    readonly position = { x: 0, z: 0 };
    constructor(
      readonly id: number,
      readonly team: 'player' | 'enemy',
    ) {}
    get alive(): boolean {
      return this.health > 0;
    }
    applyDamage(info: DamageInfo): boolean {
      this.hits.push(info);
      this.health -= info.amount;
      return this.health <= 0;
    }
  }

  it('runs interceptors by priority, then the target, then publishes', () => {
    const bus = new EventBus();
    const damage = new DamageSystem(bus);
    const order: string[] = [];
    const dealt: number[] = [];
    const blocked: Array<string | null> = [];
    bus.on('damageDealt', (r) => dealt.push(r.applied));
    bus.on('damageBlocked', (r) => blocked.push(r.cancelReason));
    damage.addInterceptor({ id: 'scale', priority: 20, intercept: (i) => { order.push('scale'); i.amount *= 0.5; } });
    const offShield = damage.addInterceptor({
      id: 'shield',
      priority: 80,
      intercept: (i) => {
        order.push('shield');
        if (i.hasTag('blockable')) i.cancel('shield');
      },
    });
    const attacker = new Dummy(2, 'enemy');
    attacker.position.x = -3;
    const target = new Dummy(1, 'player');

    const hit = damage.deal({ target, attacker, amount: 20, kind: 'melee', knockback: 4, sourceId: 'punch' });
    expect(order).toEqual(['shield', 'scale']);
    expect(hit).toMatchObject({ applied: 10, cancelled: false, defeated: false });
    expect(hit.info.baseAmount).toBe(20);
    expect(hit.info.dirX).toBeCloseTo(1, 9);
    expect(hit.info.dirZ).toBeCloseTo(0, 9);
    expect(target.health).toBe(40);

    const stopped = damage.deal({ target, attacker, amount: 20, kind: 'projectile', tags: ['blockable'] });
    expect(stopped).toMatchObject({ applied: 0, cancelled: true, cancelReason: 'shield' });
    expect(target.health).toBe(40);

    offShield();
    const finisher = damage.deal({ target, amount: 500, kind: 'trap', tags: ['blockable'] });
    expect(finisher.defeated).toBe(true);
    expect(finisher.info.attacker).toBeNull();
    const afterwards = damage.deal({ target, amount: 5, kind: 'trap' });
    expect(afterwards).toMatchObject({ cancelled: true, cancelReason: 'dead' });
    expect(dealt).toEqual([10, 250]);
    expect(blocked).toEqual(['shield']);
    expect(target.hits).toHaveLength(2);
  });
});
