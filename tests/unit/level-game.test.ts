import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ITEM_COFFEE } from '../../src/configs/items';
import type { GadgetDefinition } from '../../src/configs/GadgetDefinition';
import type { UpgradeDefinition } from '../../src/configs/UpgradeDefinition';
import { Game } from '../../src/core/Game';
import { FIXED_DT } from '../../src/core/Loop';
import { createRegistries } from '../../src/core/registries';
import { CollisionLayer } from '../../src/level/CollisionWorld';
import { LevelBuilder } from '../../src/level/LevelBuilder';
import { validateLevel } from '../../src/level/validateLevel';
import { ExitLift } from '../../src/level/interactables/exit-lift';
import { MaterialLibrary } from '../../src/render/materials';
import { NullWaveManager } from '../../src/core/contracts';
import { NullAudio, type AudioBus } from '../../src/core/services';
import flowPlugin from '../../src/flow/flow.plugin';
import basicBars from '../../src/ui/hud/basic-bars';
import mainMenu from '../../src/ui/screens/main-menu';
import { FOUNDATION_PLUGINS, pinFoundationContent } from './_foundation';

describe('registries (auto-discovery)', () => {
  const registries = createRegistries();

  it('finds the shipped content without any central list', () => {
    expect(registries.floors.ids()).toContain('lobby');
    expect(registries.floors.all()[0]?.id).toBe('lobby');
    expect(registries.interactables.ids()).toEqual(expect.arrayContaining(['coffee-machine', 'exit-lift']));
    expect(registries.props.ids()).toEqual(
      expect.arrayContaining(['column', 'tellerCounter', 'coffeeCorner', 'doorEntrance', 'liftDoor', 'windowTall', 'pendantLamp', 'bench', 'desk', 'plant']),
    );
    expect(registries.screens.ids()).toEqual(expect.arrayContaining(['main-menu', 'pause']));
    expect(registries.hudWidgets.ids()).toEqual(expect.arrayContaining(['basic-bars', 'interaction-prompt']));
    // Helper files (leading underscore) are not registered.
    for (const id of registries.props.ids()) expect(id.startsWith('_')).toBe(false);
  });

  it('placeholder UI has a low priority so a real file with the same id replaces it', () => {
    // Asserted on the stand-in modules themselves: the registry may already hold their replacements.
    expect(mainMenu.priority).toBe(-100);
    expect(basicBars.priority).toBe(-100);
    expect(flowPlugin.priority).toBe(-100);
  });
});

describe('every registered floor builds and validates', () => {
  const registries = createRegistries();
  for (const def of registries.floors.all()) {
    it(`floor "${def.id}"`, () => {
      const materials = new MaterialLibrary();
      const level = LevelBuilder.build(def, { materials, props: registries.props, interactables: registries.interactables });
      expect(validateLevel(level)).toEqual([]);
      expect(level.stats.staticMeshes).toBeGreaterThan(0);
      expect(level.stats.walkableCells).toBeGreaterThan(100);
      // Merged per material: far fewer draw calls than parts.
      expect(level.stats.staticMeshes).toBeLessThan(80);
      expect(level.stats.mergedParts).toBeGreaterThan(level.stats.staticMeshes);
      expect(level.stats.buildMs).toBeLessThan(3000);
      level.dispose();
      expect(level.isDisposed).toBe(true);
      materials.dispose();
    });
  }
});

describe('lobby: what you see is what you collide with', () => {
  const registries = createRegistries();
  const materials = new MaterialLibrary();
  const def = registries.floors.require('lobby');
  const level = LevelBuilder.build(def, { materials, props: registries.props, interactables: registries.interactables });
  const world = level.collision;
  const nav = level.nav;
  afterAll(() => {
    level.dispose();
    materials.dispose();
  });

  it('is about 40 x 28 m with the required gameplay data', () => {
    expect(def.bounds.maxX - def.bounds.minX).toBe(40);
    expect(def.bounds.maxZ - def.bounds.minZ).toBe(28);
    expect(def.hostages.length).toBeGreaterThanOrEqual(3);
    expect(def.waves.length).toBeGreaterThanOrEqual(1);
    expect(def.enemyEntries.map((e) => e.id)).toEqual(['main-door', 'staff-door']);
    expect(def.exits[0]?.kind).toBe('lift');
    expect(def.patrolRoutes.length).toBeGreaterThanOrEqual(2);
    expect(level.spawnPointsWithTag('cover').length).toBeGreaterThanOrEqual(4);
    expect(level.getDoor('door-main')).toBeDefined();
    expect(level.getDoor('door-staff')).toBeDefined();
    expect(level.getDoor('lift-east')).toBeDefined();
    expect(level.anchors.has('coffee-corner:machine')).toBe(true);
    expect(level.anchors.has('counter-1:teller')).toBe(true);
  });

  it('columns are solid cover: they block movement, sight and projectiles', () => {
    for (const x of [-13, -5, 5, 13]) {
      for (const z of [-2.5, 6.5]) {
        expect(world.circleBlocked(x, z, 0.1, CollisionLayer.Move)).toBe(true);
        expect(world.circleBlocked(x, z, 0.1, CollisionLayer.Projectile)).toBe(true);
        expect(world.hasLineOfSight(x - 2, z, x + 2, z)).toBe(false);
        expect(nav.isWalkable(x, z)).toBe(false);
        // Usable as cover: there is room to stand on at least three sides.
        const sides = [nav.isWalkable(x + 1.5, z), nav.isWalkable(x - 1.5, z), nav.isWalkable(x, z + 1.5), nav.isWalkable(x, z - 1.5)];
        expect(sides.filter(Boolean).length).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('teller counters block walking but not sight; the glass stops projectiles', () => {
    for (const x of [-10, -6, -2, 2, 6, 10]) {
      expect(world.circleBlocked(x, -9, 0.1, CollisionLayer.Move)).toBe(true);
      expect(nav.isWalkable(x, -9)).toBe(false);
    }
    expect(world.hasLineOfSight(0, -6, 0, -11.5)).toBe(true);
    expect(world.segmentClear(0, -6, 0, -11.5, CollisionLayer.Projectile)).toBe(false);
    expect(world.segmentClear(0, -6, 0, -11.5, CollisionLayer.Move)).toBe(false);
    // The staff side is reachable around the ends of the counter line.
    expect(nav.findPath(def.playerSpawn.x, def.playerSpawn.z, 0, -11.6)).not.toBeNull();
  });

  it('outer walls enclose the hall; the hero cannot leave through the robbers’ doors', () => {
    const hero = world.addBody({ x: 0, z: 10, radius: 0.38, collidesWith: CollisionLayer.Move | CollisionLayer.PlayerBlock });
    world.moveBody(hero, 0, 12);
    expect(hero.z).toBeLessThan(14.2);
    const robber = world.addBody({ x: 0, z: 18.4, radius: 0.4 });
    level.getDoor('door-main')?.setOpen(true, true);
    world.moveBody(robber, 0, -7);
    expect(robber.z).toBeCloseTo(11.4, 3);
    world.removeBody(hero);
    world.removeBody(robber);
    for (const [x, z, dx, dz] of [
      [0, 0, -40, 0],
      [0, 0, 40, 0],
      [-12, 0, 0, -40],
      [16.5, 8, 0, 40],
      [19, 2, 40, 0],
    ] as const) {
      const body = world.addBody({ x, z, radius: 0.38, collidesWith: CollisionLayer.Move | CollisionLayer.PlayerBlock });
      world.moveBody(body, dx, dz);
      expect(body.x).toBeGreaterThan(def.bounds.minX);
      expect(body.x).toBeLessThan(def.bounds.maxX + 1.2);
      expect(body.z).toBeGreaterThan(def.bounds.minZ);
      expect(body.z).toBeLessThan(def.bounds.maxZ + 0.2);
      world.removeBody(body);
    }
  });

  it('enemies can walk from each entry to the hero spawn', () => {
    for (const entry of def.enemyEntries) {
      const path = nav.findPath(entry.x, entry.z, def.playerSpawn.x, def.playerSpawn.z);
      expect(path, entry.id).not.toBeNull();
    }
  });
});

describe('headless Game', () => {
  let game: Game;
  beforeAll(() => {
    // The bare foundation: plugins added later (combat, AI, waves, audio) are left out on purpose,
    // so these tests keep describing the default services whatever content is added.
    game = new Game({ storage: null, seed: 42, noAutoPlugins: true });
    pinFoundationContent(game.ctx);
    game.boot();
  });
  afterAll(() => game.dispose());
  // The tests share one game on purpose (state carries over); inputs never do.
  beforeEach(() => game.scripted.releaseAll());

  it('boots into the main menu with the lobby as backdrop and does not simulate', () => {
    const ctx = game.ctx;
    expect(ctx.state.current).toBe('MainMenu');
    expect(ctx.render).toBeNull();
    expect(ctx.ui).toBeNull();
    expect(ctx.level?.id).toBe('lobby');
    expect(game.simulate(1)).toBe(0);
    expect(ctx.time.tick).toBe(0);
    expect(ctx.loc.lang).toBe('ru');
  });

  it('Play loads the lobby and puts the hero in ActionMode', () => {
    const ctx = game.ctx;
    const seen: string[] = [];
    const off = ctx.events.onAny((name) => seen.push(name));
    game.startRun({ newGame: true });
    off();
    expect(ctx.state.current).toBe('ActionMode');
    expect(ctx.run.floorId).toBe('lobby');
    expect(seen).toContain('gameStateChanged');
    expect(seen).toContain('runStarted');
    const spawn = ctx.level!.def.playerSpawn;
    expect(ctx.player.position).toEqual({ x: spawn.x, z: spawn.z });
    expect(ctx.player.facing).toBeCloseTo(spawn.facing, 9);
    expect(ctx.player.body).not.toBeNull();
    expect(ctx.player.stats.health).toBe(100);
  });

  it('simulate() advances exactly seconds x 60 ticks and moves the hero by input', () => {
    const ctx = game.ctx;
    const tick = ctx.time.tick;
    const z0 = ctx.player.position.z;
    game.scripted.hold('moveForward');
    expect(game.simulate(1)).toBe(60);
    expect(ctx.time.tick).toBe(tick + 60);
    expect(ctx.time.simTime).toBeCloseTo((tick + 60) / 60, 9);
    // The camera looks south behind the hero, so "forward" is +Z at 6.5 m/s.
    expect(ctx.player.position.z - z0).toBeGreaterThan(6);
    expect(ctx.player.position.z - z0).toBeLessThan(6.5);
    expect(Math.abs(ctx.player.position.x)).toBeLessThan(0.05);
    expect(ctx.run.floorTime).toBeCloseTo(1, 6);
  });

  it('the hero is stopped by the entrance and never leaves the hall', () => {
    const ctx = game.ctx;
    game.scripted.hold('moveForward');
    game.simulate(4);
    expect(ctx.player.controller.touchingWall).toBe(true);
    game.scripted.releaseAll();
    expect(ctx.player.position.z).toBeLessThan(14);
    expect(ctx.player.position.z).toBeGreaterThan(12.5);
    // Rendered position follows the simulated one.
    expect(ctx.player.object3d.position.z).toBeCloseTo(ctx.player.position.z, 6);
  });

  it('dash and sprint change stamina as specified, through the whole game loop', () => {
    const ctx = game.ctx;
    // Stand by the entrance looking north: the central aisle is free for 18 m.
    ctx.player.teleport(0, 11, Math.PI);
    ctx.camera.follow(ctx.player, Math.PI);
    game.simulate(8);
    expect(ctx.player.stats.stamina).toBe(100);
    game.scripted.press('dash');
    game.simulate(FIXED_DT);
    expect(ctx.player.stats.stamina).toBe(75);
    expect(ctx.player.controller.isDashing).toBe(true);
    game.simulate(0.25);
    expect(ctx.player.controller.isDashing).toBe(false);
    game.simulate(3);
    expect(ctx.player.stats.stamina).toBe(100);
    const z = ctx.player.position.z;
    game.scripted.hold('moveForward');
    game.scripted.hold('sprint');
    game.simulate(1);
    expect(ctx.player.stats.stamina).toBeCloseTo(80, 6);
    expect(ctx.player.controller.speed).toBeCloseTo(6.5 * 1.45, 6);
    expect(z - ctx.player.position.z).toBeGreaterThan(8.5);
    game.scripted.releaseAll();
    game.simulate(1);
    expect(ctx.player.stats.stamina).toBeCloseTo(95, 6);
  });

  it('the pause action freezes the simulation and resumes it', () => {
    const ctx = game.ctx;
    game.scripted.press('pause');
    const ran = game.simulate(1);
    expect(ran).toBe(1);
    expect(ctx.state.current).toBe('Paused');
    expect(game.simulate(1)).toBe(0);
    game.scripted.press('pause');
    game.frame(FIXED_DT);
    expect(ctx.state.current).toBe('ActionMode');
  });

  it('damage goes through the pipeline; a dash makes the hero invulnerable; 0 HP is a knock-out', () => {
    const ctx = game.ctx;
    const defeated: unknown[] = [];
    const off = ctx.events.on('playerDefeated', (e) => defeated.push(e));
    const hit = ctx.damage.deal({ target: ctx.player, amount: 30, kind: 'script' });
    expect(hit.applied).toBe(30);
    expect(ctx.player.stats.health).toBe(70);
    // Mercy window: for playerMercyInvulnerability seconds after a hit nothing else lands.
    expect(ctx.damage.deal({ target: ctx.player, amount: 20, kind: 'script' })).toMatchObject({ cancelled: true, cancelReason: 'invulnerable' });
    game.simulate(ctx.config.balance.playerMercyInvulnerability + 0.1);
    ctx.player.stats.addModifier({ id: 'armor', stat: 'damageTakenMultiplier', op: 'mul', value: 0.5 });
    expect(ctx.damage.deal({ target: ctx.player, amount: 20, kind: 'script' }).applied).toBe(10);
    ctx.player.stats.removeModifier('armor');
    game.simulate(2);
    game.scripted.press('dash');
    game.simulate(FIXED_DT);
    const blocked = ctx.damage.deal({ target: ctx.player, amount: 50, kind: 'melee' });
    expect(blocked).toMatchObject({ cancelled: true, cancelReason: 'invulnerable' });
    game.simulate(1);
    const ko = ctx.damage.deal({ target: ctx.player, amount: 500, kind: 'script' });
    expect(ko.defeated).toBe(true);
    expect(ctx.player.alive).toBe(false);
    expect(ctx.player.isDefeated).toBe(true);
    expect(defeated).toHaveLength(1);
    off();
    ctx.player.revive();
    expect(ctx.player.stats.health).toBe(100);
    expect(ctx.player.isDefeated).toBe(false);
  });

  it('coffee machine: hold interact 0.6 s to take coffee (+30 stamina, up to 3 cups)', () => {
    const ctx = game.ctx;
    const coffee = ctx.level!.getInteractable('coffee-lobby')!;
    const spot = ctx.level!.nav.nearestWalkable(coffee.position.x + 1.1, coffee.position.z, 2)!;
    ctx.player.teleport(spot.x, spot.z, Math.atan2(coffee.position.x - spot.x, coffee.position.z - spot.z));
    ctx.player.stats.drainStamina(60);
    // A coffee gadget added later may hand out cups at the start of a run and set its own limit.
    ctx.player.inventory.setCap(ITEM_COFFEE, 3);
    ctx.player.inventory.set(ITEM_COFFEE, 0);
    game.simulate(FIXED_DT);
    expect(ctx.interaction.focus).toBe(coffee);
    expect(ctx.loc.t(coffee.promptKey)).toBe('Взять кофе');
    const stamina = ctx.player.stats.stamina;
    const picked: Array<{ kind: string; id: string; itemId: string | null; amount: number }> = [];
    const offPickup = ctx.events.on('pickupCollected', (e) => picked.push({ kind: e.kind, id: e.id, itemId: e.itemId, amount: e.amount }));
    game.scripted.hold('interact');
    game.simulate(0.3);
    expect(ctx.interaction.holdProgress).toBeGreaterThan(0.4);
    expect(ctx.player.inventory.count(ITEM_COFFEE)).toBe(0);
    game.simulate(0.4);
    expect(ctx.player.inventory.count(ITEM_COFFEE)).toBe(3);
    // Every pickup announces itself the same way (HUD feed, sound, statistics).
    expect(picked).toEqual([{ kind: 'coffee-machine', id: 'coffee-lobby', itemId: ITEM_COFFEE, amount: 3 }]);
    offPickup();
    expect(ctx.player.stats.stamina).toBeGreaterThan(stamina + 30);
    // Full: no more prompt until a cup is used.
    game.simulate(0.2);
    expect(ctx.interaction.focus).toBeNull();
    game.scripted.releaseAll();
    ctx.player.inventory.remove(ITEM_COFFEE, 1);
    game.simulate(FIXED_DT);
    expect(ctx.interaction.focus).toBe(coffee);
  });

  it('exit lift: open without a wave manager, locked while waves are pending, publishes exitRequested', () => {
    const ctx = game.ctx;
    const lift = ctx.level!.getInteractable('lift-east') as ExitLift;
    expect(lift).toBeInstanceOf(ExitLift);
    game.simulate(FIXED_DT);
    expect(lift.isLocked).toBe(false);

    class Waves extends NullWaveManager {
      override readonly waveCount = 3;
    }
    ctx.services.provide('waves', new Waves());
    game.simulate(FIXED_DT);
    expect(lift.isLocked).toBe(true);
    expect(lift.promptKey).toBe('interact.liftLocked');
    expect(ctx.level!.getDoor('lift-east')!.locked).toBe(true);
    ctx.events.emit('allWavesCleared', { floorId: 'lobby' });
    game.simulate(FIXED_DT);
    expect(lift.isLocked).toBe(false);

    const exits: string[] = [];
    const off = ctx.events.on('exitRequested', (e) => exits.push(e.exitId));
    ctx.player.teleport(18.4, 2, Math.PI / 2);
    game.simulate(FIXED_DT);
    expect(ctx.interaction.focus).toBe(lift);
    game.scripted.hold('interact');
    game.simulate(0.6);
    game.scripted.releaseAll();
    expect(exits).toEqual(['lift-east']);
    off();
    ctx.services.provide('waves', new NullWaveManager());
  });

  it('gadgets: slot key, charges, cooldown, and failure reasons', () => {
    const ctx = game.ctx;
    let used = 0;
    const coffeeBoost: GadgetDefinition = {
      id: 'test-coffee',
      slot: 1,
      nameKey: 'x',
      descKey: 'x',
      icon: 'cup',
      cooldown: 2,
      chargeItem: ITEM_COFFEE,
      maxCharges: 3,
      initialCharges: 2,
      use(c) {
        used++;
        c.player.stats.addModifier({ id: 'coffee-rush', stat: 'moveSpeed', op: 'mul', value: 1.2, duration: 1, source: 'gadget:test-coffee' });
      },
    };
    ctx.registries.gadgets.register(coffeeBoost, 'test');
    expect(ctx.gadgets.equip(1, 'test-coffee')).toBe(true);
    expect(ctx.gadgets.equip(2, 'missing')).toBe(false);
    ctx.gadgets.resetForRun();
    expect(ctx.gadgets.getCharges(1)).toBe(2);
    const events: string[] = [];
    const offA = ctx.events.on('gadgetUsed', (e) => events.push(`used:${e.gadgetId}`));
    const offB = ctx.events.on('gadgetFailed', (e) => events.push(`failed:${e.reason}`));
    game.scripted.press('slot1');
    game.simulate(FIXED_DT);
    expect(used).toBe(1);
    expect(ctx.gadgets.getCharges(1)).toBe(1);
    expect(ctx.player.stats.get('moveSpeed')).toBeCloseTo(7.8, 9);
    expect(ctx.gadgets.whyNot(1)).toBe('cooldown');
    game.scripted.press('slot1');
    game.simulate(0.5);
    expect(used).toBe(1);
    game.simulate(1.6);
    expect(ctx.player.stats.get('moveSpeed')).toBe(6.5);
    expect(ctx.gadgets.whyNot(1)).toBeNull();
    expect(ctx.gadgets.use(1)).toBe(true);
    game.simulate(2.1);
    expect(ctx.gadgets.whyNot(1)).toBe('noCharges');
    expect(ctx.gadgets.use(1)).toBe(false);
    game.scripted.press('slot3');
    game.simulate(FIXED_DT);
    expect(events).toEqual(['used:test-coffee', 'failed:cooldown', 'used:test-coffee', 'failed:noCharges', 'failed:empty']);
    offA();
    offB();
    ctx.gadgets.unequip(1);
    ctx.registries.gadgets.unregister('test-coffee');
  });

  it('upgrades: purchase rules and permanent modifiers', () => {
    const ctx = game.ctx;
    const tough: UpgradeDefinition = {
      id: 'test-tough',
      branch: 'security',
      tier: 1,
      nameKey: 'x',
      descKey: 'x',
      icon: 'shield',
      maxRank: 2,
      costs: [50, 120],
      modifiers: (rank) => [{ stat: 'maxHealth', op: 'add', value: 20 * rank }],
    };
    const elite: UpgradeDefinition = { ...tough, id: 'test-elite', tier: 2, maxRank: 1, costs: [10], requires: ['test-tough'], requiredLevel: 5, modifiers: () => [{ stat: 'critChance', op: 'add', value: 0.1 }] };
    ctx.registries.upgrades.register(tough, 'test');
    ctx.registries.upgrades.register(elite, 'test');
    expect(ctx.upgrades.availability('nope')).toMatchObject({ ok: false, reason: 'unknown' });
    expect(ctx.upgrades.availability('test-tough')).toMatchObject({ ok: false, reason: 'currency', cost: 50, rank: 0, maxRank: 2 });
    ctx.upgrades.addCurrency(200);
    // Checks run in this order: unknown, maxRank, level, requires, currency.
    expect(ctx.upgrades.availability('test-elite')).toMatchObject({ ok: false, reason: 'level' });
    ctx.player.stats.setLevel(5);
    expect(ctx.upgrades.availability('test-elite')).toMatchObject({ ok: false, reason: 'requires' });
    ctx.player.stats.setLevel(1);
    expect(ctx.upgrades.purchase('test-tough')).toBe(true);
    expect(ctx.upgrades.currency).toBe(150);
    expect(ctx.player.stats.maxHealth).toBe(120);
    expect(ctx.upgrades.availability('test-elite')).toMatchObject({ ok: false, reason: 'level' });
    expect(ctx.upgrades.purchase('test-tough')).toBe(true);
    expect(ctx.upgrades.currency).toBe(30);
    expect(ctx.player.stats.maxHealth).toBe(140);
    expect(ctx.upgrades.availability('test-tough')).toMatchObject({ ok: false, reason: 'maxRank', cost: 0 });
    expect(ctx.upgrades.purchase('test-tough')).toBe(false);
    ctx.player.stats.setLevel(5);
    expect(ctx.upgrades.purchase('test-elite')).toBe(true);
    expect(ctx.player.stats.get('critChance')).toBeCloseTo(0.25, 9);
    expect(ctx.save.data.profile.upgrades).toEqual({ 'test-tough': 2, 'test-elite': 1 });
    expect(ctx.player.stats.listModifiers().filter((m) => m.source === 'upgrade:test-tough')).toHaveLength(1);
    ctx.upgrades.resetAll();
    expect(ctx.player.stats.maxHealth).toBe(100);
    expect(ctx.player.stats.get('critChance')).toBe(0.15);
    ctx.registries.upgrades.unregister('test-tough');
    ctx.registries.upgrades.unregister('test-elite');
    ctx.player.stats.setLevel(1);
  });

  it('persistProfile / applyProfile round-trip the hero through the save', () => {
    const ctx = game.ctx;
    ctx.player.stats.addXp(500, 'test', true);
    ctx.player.inventory.set(ITEM_COFFEE, 2);
    game.persistProfile();
    expect(ctx.save.data.profile.totalXp).toBe(500);
    expect(ctx.save.data.profile.level).toBe(ctx.player.stats.level);
    expect(ctx.save.data.profile.inventory[ITEM_COFFEE]).toBe(2);
    ctx.player.stats.setTotalXp(0);
    ctx.player.inventory.clear();
    game.applyProfile();
    expect(ctx.player.stats.totalXp).toBe(500);
    expect(ctx.player.inventory.count(ITEM_COFFEE)).toBe(2);
  });

  it('plays the documented sound ids through the audio service', () => {
    const ctx = game.ctx;
    const played: string[] = [];
    class Recorder extends NullAudio {
      override play(id: string): void {
        played.push(id);
      }
    }
    ctx.services.provide('audio', new Recorder());
    ctx.player.revive();
    ctx.player.teleport(0, 11, Math.PI);
    ctx.camera.follow(ctx.player, Math.PI);
    game.scripted.hold('moveForward');
    // Footsteps are driven by the rendered frames, so advance in frame-sized slices.
    for (let i = 0; i < 30; i++) game.simulate(2 * FIXED_DT);
    expect(played.filter((id) => id === 'player.step').length).toBeGreaterThanOrEqual(2);
    expect(played).not.toContain('player.dash');
    game.scripted.press('dash');
    game.simulate(0.1);
    expect(played.filter((id) => id === 'player.dash')).toHaveLength(1);
    game.scripted.releaseAll();
    ctx.player.stats.addXp(ctx.player.stats.xpForNextLevel, 'test', true);
    ctx.player.stats.flush();
    expect(played).toContain('level.up');
    game.simulate(1);
    ctx.damage.deal({ target: ctx.player, amount: 5, kind: 'script' });
    expect(played).toContain('player.hurt');
    // Standing still is silent.
    const steps = played.filter((id) => id === 'player.step').length;
    for (let i = 0; i < 30; i++) game.simulate(2 * FIXED_DT);
    expect(played.filter((id) => id === 'player.step').length).toBe(steps);
    ctx.services.provide('audio', new NullAudio());
    ctx.player.revive();
  });

  it('returns to the menu and can start again from a fresh floor', () => {
    const ctx = game.ctx;
    const played = ctx.level;
    game.returnToMenu();
    expect(ctx.state.current).toBe('MainMenu');
    expect(game.simulate(1)).toBe(0);
    // A floor that has been played on is rebuilt; the untouched menu backdrop is reused by Play.
    expect(ctx.level).not.toBe(played);
    expect(played?.isDisposed).toBe(true);
    const backdrop = ctx.level;
    game.startRun({ newGame: true });
    expect(ctx.level).toBe(backdrop);
    expect(ctx.state.current).toBe('ActionMode');
    const spawn = ctx.level!.def.playerSpawn;
    expect(ctx.player.position).toEqual({ x: spawn.x, z: spawn.z });
  });
});

describe('plugins', () => {
  it('are installed at boot, before the saved settings reach the services they provide', () => {
    const calls: string[] = [];
    class Recorder extends NullAudio {
      override setVolume(bus: AudioBus, volume: number): void {
        calls.push(`${bus}:${volume}`);
      }
    }
    let installed = 0;
    const game = new Game({
      storage: null,
      noAutoPlugins: true,
      plugins: [
        {
          id: 'test-audio',
          install(ctx) {
            installed++;
            ctx.services.provide('audio', new Recorder());
            return () => {
              installed--;
            };
          },
        },
      ],
    });
    game.boot();
    expect(installed).toBe(1);
    expect(calls).toEqual(['master:0.8', 'music:0.6', 'sfx:0.9']);
    game.ctx.settings.set('sfxVolume', 0.5);
    expect(calls[calls.length - 1]).toBe('sfx:0.5');
    game.dispose();
    expect(installed).toBe(0);
  });
});

describe('determinism', () => {
  const run = (): string => {
    const game = new Game({ storage: null, seed: 'replay', noAutoPlugins: true, plugins: FOUNDATION_PLUGINS });
    pinFoundationContent(game.ctx);
    game.boot();
    game.startRun({ newGame: true });
    const s = game.scripted;
    s.hold('moveForward');
    game.simulate(0.7);
    s.hold('moveLeft');
    s.hold('sprint');
    game.simulate(1.3);
    s.press('dash');
    game.simulate(0.5);
    s.release('moveForward');
    s.setAxis('look', 0.8, 0);
    game.simulate(1.1);
    s.releaseAll();
    game.simulate(0.4);
    const ctx = game.ctx;
    const out = JSON.stringify({
      tick: ctx.time.tick,
      x: ctx.player.position.x,
      z: ctx.player.position.z,
      facing: ctx.player.facing,
      stamina: ctx.player.stats.stamina,
      rng: ctx.rng.getState(),
      roll: ctx.rng.next(),
      camera: ctx.camera.describe(),
    });
    game.dispose();
    return out;
  };

  it('the same seed and inputs give bit-identical results', () => {
    const a = run();
    const b = run();
    expect(a).toBe(b);
    expect(JSON.parse(a).tick).toBe(240);
  });
});
