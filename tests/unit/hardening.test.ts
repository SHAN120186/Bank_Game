import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { EnemyBody } from '../../src/configs/EnemyDefinition';
import type { WaveDefinition } from '../../src/configs/WaveDefinition';
import { teamsHostile, type DamageInfo, type DamageTarget, type Team } from '../../src/core/Damage';
import { EventBus } from '../../src/core/EventBus';
import { ENEMY_TYPE_IDS, INTERACTABLE_KINDS } from '../../src/core/ids';
import { BUTTON_ACTIONS, detectTouchDevice, InputManager, InputSample, type ButtonAction } from '../../src/core/Input';
import { KeyboardMouseSource, MOUSE_CLICK_MAX_MS, MOUSE_DRAG_THRESHOLD_PX } from '../../src/core/input/KeyboardMouseSource';
import { defaultSettings } from '../../src/core/SaveSystem';
import { NullVfx, type IVfx, type VfxHandle, type VfxKind, type VfxOptions } from '../../src/core/services';
import { defineSetting } from '../../src/core/SettingsSchema';
import { FIXED_DT } from '../../src/core/Loop';
import type { Vec3 } from '../../src/core/types';
import { CollisionLayer } from '../../src/level/CollisionWorld';
import { validateLevel } from '../../src/level/validateLevel';
import { CameraRig } from '../../src/render/CameraRig';
import { AUDITOR_APPEARANCE, CharacterFactory, type CharacterRig } from '../../src/render/CharacterRig';
import { cheaperPreset, QualityGovernor } from '../../src/render/QualityGovernor';
import comboCounter from '../../src/ui/hud/combo-counter';
import { arenaFloor, createFight, enemyType, memoryStorage, yawTo } from './_fight';

/**
 * Regression tests of the hardening pass: one block per defect that was found in review. Each
 * test names the rule it protects, not the code that implements it.
 */

// A setting only this file knows. It joins SettingsData the way a module's own setting does, so the
// type check of the whole project proves that no core file has to list a merged key.
declare module '../../src/core/SaveSystem' {
  interface SettingsData {
    testOnlyGain: number;
  }
}

// ---- a few stand-ins -------------------------------------------------------------------------------

/** Anything that can be hit: a colleague, a vase, a turret. */
function target(id: number, team: Team, x: number, z: number, radius = 0.4): DamageTarget & { hits: DamageInfo[]; health: number } {
  const t = {
    id,
    team,
    alive: true,
    position: { x, z },
    radius,
    height: 1.6,
    hits: [] as DamageInfo[],
    health: 1000,
    applyDamage(info: DamageInfo): boolean {
      t.hits.push(info);
      t.health -= info.amount;
      return false;
    },
  };
  return t;
}

type Listener = (event: Record<string, unknown>) => void;
/** The little of the DOM that the keyboard-and-mouse source touches. */
class FakeNode {
  private readonly listeners = new Map<string, Listener[]>();
  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type);
    if (list) this.listeners.set(type, list.filter((l) => l !== fn));
  }
  fire(type: string, event: Record<string, unknown> = {}): void {
    for (const fn of this.listeners.get(type) ?? []) fn({ preventDefault: () => undefined, target: null, ...event });
  }
}

function fakeCanvas(): { canvas: FakeNode & { ownerDocument: unknown }; win: FakeNode; doc: FakeNode & { pointerLockElement: unknown; hidden: boolean } } {
  const win = new FakeNode();
  const doc = Object.assign(new FakeNode(), { pointerLockElement: null as unknown, hidden: false, defaultView: win });
  const canvas = Object.assign(new FakeNode(), { ownerDocument: doc as unknown });
  return { canvas, win, doc };
}

/** A VFX service that claims some kinds and writes down what it was asked to draw. */
class RecordingVfx extends NullVfx implements IVfx {
  readonly spawned: Array<{ kind: VfxKind; opts: VfxOptions | undefined; handle: VfxHandle & { stopped: boolean } }> = [];
  constructor(private readonly kinds: readonly VfxKind[]) {
    super();
  }
  override handles(kind: VfxKind): boolean {
    return this.kinds.includes(kind);
  }
  override spawn(kind: VfxKind, _position: Vec3, opts?: VfxOptions): VfxHandle | null {
    if (!this.handles(kind)) return null;
    const handle = {
      alive: true,
      stopped: false,
      stop(): void {
        handle.alive = false;
        handle.stopped = true;
      },
    };
    this.spawned.push({ kind, opts, handle });
    return handle;
  }
}

// ---- input ------------------------------------------------------------------------------------------

describe('input: a press belongs to the screen it was made on', () => {
  it('a button pressed on the menu does not act in the game that starts on the same frame (R2-F1)', () => {
    const f = createFight({ start: false });
    const { ctx, game } = f;
    // Gamepad A is "confirm" on the menu and "dash" in play: the press arrives, the menu starts the run.
    game.scripted.press('dash');
    game.scripted.press('attackLight');
    game.frame(FIXED_DT);
    ctx.services.flow.startShift();
    f.ticks(12);
    expect(f.events('playerDashed')).toHaveLength(0);
    expect(f.events('attackStarted')).toHaveLength(0);
    // A press made in play still works.
    game.scripted.press('dash');
    f.ticks(3);
    expect(f.events('playerDashed')).toHaveLength(1);
    f.dispose();
  });

  it('pause and resume do not replay the key that closed the pause screen', () => {
    const f = createFight();
    const { ctx, game } = f;
    ctx.state.pause();
    game.scripted.press('dash');
    game.frame(FIXED_DT);
    ctx.state.resume();
    f.ticks(6);
    expect(f.events('playerDashed')).toHaveLength(0);
    f.dispose();
  });
});

describe('mouse: a drag turns the camera, a click attacks (R2-F3)', () => {
  const sample = (source: KeyboardMouseSource): InputSample & { taps: { has(action: ButtonAction): boolean } } => {
    const out = new InputSample();
    source.sample(out, FIXED_DT);
    return Object.assign(out, { taps: { has: (action: ButtonAction) => out.tapped[BUTTON_ACTIONS.indexOf(action)] === 1 } });
  };

  it('a drag past the threshold never attacks and turns the view', () => {
    const { canvas, win } = fakeCanvas();
    const source = new KeyboardMouseSource();
    source.attach(canvas as unknown as HTMLElement);
    canvas.fire('mousedown', { button: 0, timeStamp: 1000 });
    win.fire('mousemove', { movementX: MOUSE_DRAG_THRESHOLD_PX + 20, movementY: 0, timeStamp: 1050 });
    const during = sample(source);
    expect(during.lookX).not.toBe(0);
    win.fire('mouseup', { button: 0, timeStamp: 1100 });
    const after = sample(source);
    expect(during.taps.has('attackLight') || after.taps.has('attackLight')).toBe(false);
    source.detach();
  });

  it('a short press without travel is a click: the attack fires on release', () => {
    const { canvas, win } = fakeCanvas();
    const source = new KeyboardMouseSource();
    source.attach(canvas as unknown as HTMLElement);
    canvas.fire('mousedown', { button: 0, timeStamp: 2000 });
    expect(sample(source).taps.has('attackLight')).toBe(false);
    win.fire('mouseup', { button: 0, timeStamp: 2000 + MOUSE_CLICK_MAX_MS - 50 });
    expect(sample(source).taps.has('attackLight')).toBe(true);
    // The right button is the heavy attack, by the same rule.
    canvas.fire('mousedown', { button: 2, timeStamp: 3000 });
    win.fire('mouseup', { button: 2, timeStamp: 3080 });
    expect(sample(source).taps.has('attackHeavy')).toBe(true);
    // A long hold without travel is neither a click nor a drag.
    canvas.fire('mousedown', { button: 0, timeStamp: 4000 });
    win.fire('mouseup', { button: 0, timeStamp: 4000 + MOUSE_CLICK_MAX_MS + 200 });
    expect(sample(source).taps.has('attackLight')).toBe(false);
    source.detach();
  });

  it('under pointer lock there is nothing to drag: the attack fires on mousedown', () => {
    const { canvas, doc } = fakeCanvas();
    const source = new KeyboardMouseSource();
    source.attach(canvas as unknown as HTMLElement);
    doc.pointerLockElement = canvas;
    canvas.fire('mousedown', { button: 0, timeStamp: 5000 });
    expect(sample(source).taps.has('attackLight')).toBe(true);
    source.detach();
  });
});

describe('touch devices are recognised before the first touch (R2-F9)', () => {
  const win = (touchPoints: number, coarse: boolean, fine: boolean): Window & typeof globalThis =>
    ({
      navigator: { maxTouchPoints: touchPoints },
      matchMedia: (q: string) => ({ matches: q.includes('any-pointer: fine') ? fine : q.includes('pointer: coarse') ? coarse : false }),
    }) as unknown as Window & typeof globalThis;

  it('a coarse pointer with touch points and no fine pointer is a touch device', () => {
    expect(detectTouchDevice(win(5, true, false))).toBe(true);
    expect(detectTouchDevice(win(0, true, false))).toBe(false);
    // A laptop with a touch screen keeps its mouse and keyboard prompts.
    expect(detectTouchDevice(win(10, true, true))).toBe(false);
    expect(detectTouchDevice(win(5, false, false))).toBe(false);
    expect(detectTouchDevice(null)).toBe(false);
  });

  it('the input manager reports "touch" as soon as it is attached on such a device', () => {
    const bus = new EventBus();
    const input = new InputManager(bus);
    const seen: string[] = [];
    bus.on('inputDeviceChanged', (e) => seen.push(e.device));
    const { canvas, doc } = fakeCanvas();
    (doc as unknown as { defaultView: unknown }).defaultView = Object.assign(new FakeNode(), win(5, true, false));
    input.attach(canvas as unknown as HTMLElement);
    expect(input.lastDevice).toBe('touch');
    expect(seen).toEqual(['touch']);
  });
});

// ---- who can be hit ------------------------------------------------------------------------------

describe('damage targets: combat reaches everything that registered (R1-M1)', () => {
  it('teams: same side never, ally stands with the player, neutral hits and is hit by all', () => {
    const table: Array<[Team, Team, boolean]> = [
      ['player', 'enemy', true],
      ['enemy', 'player', true],
      ['player', 'player', false],
      ['enemy', 'enemy', false],
      ['player', 'ally', false],
      ['ally', 'player', false],
      ['ally', 'enemy', true],
      ['enemy', 'ally', true],
      ['player', 'neutral', true],
      ['enemy', 'neutral', true],
      ['neutral', 'player', true],
      ['neutral', 'ally', true],
      ['neutral', 'neutral', false],
    ];
    for (const [attacker, victim, hostile] of table) expect(teamsHostile(attacker, victim), `${attacker} -> ${victim}`).toBe(hostile);
  });

  it('the hero and every enemy are registered; despawn and unload remove them', () => {
    const f = createFight({ types: [enemyType('bag')] });
    const { ctx } = f;
    const bag = f.spawn('bag', 0, 4);
    const ids = () => ctx.damage.targets.map((t) => t.id);
    expect(ids()).toContain(ctx.player.id);
    expect(ids()).toContain(bag.id);
    bag.despawn();
    expect(ids()).not.toContain(bag.id);
    f.game.unloadFloor();
    expect(ctx.damage.targets).toHaveLength(0);
    f.dispose();
  });

  it('a swing hits a registered prop and an enemy, never an ally in the same arc', () => {
    const f = createFight({ types: [enemyType('bag')] });
    const { ctx, game } = f;
    f.place(0, 0, 0);
    const bag = f.spawn('bag', 0.5, 1.5);
    const vase = target(9001, 'neutral', -0.5, 1.4, 0.3);
    const colleague = target(9002, 'ally', 0, 1.2, 0.35);
    ctx.damage.registerTarget(vase);
    const off = ctx.damage.registerTarget(colleague);
    game.scripted.press('attackLight');
    f.until(() => !ctx.player.combat.isAttacking && f.events('attackStarted').length > 0, 120);
    const hit = f.events('damageDealt').map((e) => e.payload.info.target.id);
    expect(hit).toContain(bag.id);
    expect(hit).toContain(vase.id);
    expect(vase.hits).toHaveLength(1);
    expect(colleague.hits).toHaveLength(0);
    off();
    expect(ctx.damage.targets).not.toContain(colleague);
    f.dispose();
  });

  it('an enemy shot hits the ally who stands in its way, not only the hero', () => {
    const f = createFight();
    const { ctx } = f;
    f.place(0, 0, 0);
    const colleague = target(9003, 'ally', 0, 4, 0.4);
    ctx.damage.registerTarget(colleague);
    ctx.services.projectiles.fire({ owner: null, team: 'enemy', x: 0, z: 8, dirX: 0, dirZ: -1, speed: 10, radius: 0.15, lifetime: 3, damage: 7 });
    f.until(() => f.events('projectileHit').length > 0, 120);
    const hit = f.last('projectileHit');
    expect(hit?.payload.targetId).toBe(colleague.id);
    expect(hit?.payload.applied).toBe(7);
    expect(colleague.hits).toHaveLength(1);
    expect(ctx.player.stats.health).toBe(ctx.player.stats.get('maxHealth'));
    f.dispose();
  });

  it('a shot fired by the hero side passes allies and hits the enemy', () => {
    const f = createFight({ types: [enemyType('bag')] });
    const { ctx } = f;
    f.place(0, -6, 0);
    const colleague = target(9004, 'ally', 0, 2, 0.4);
    ctx.damage.registerTarget(colleague);
    const bag = f.spawn('bag', 0, 5);
    ctx.services.projectiles.fire({ owner: null, team: 'player', x: 0, z: 0, dirX: 0, dirZ: 1, speed: 10, radius: 0.15, lifetime: 3, damage: 5 });
    f.until(() => f.events('projectileHit').length > 0, 120);
    expect(f.last('projectileHit')?.payload.targetId).toBe(bag.id);
    expect(colleague.hits).toHaveLength(0);
    f.dispose();
  });

  it('an area attack of an enemy hurts every hostile target in reach once', () => {
    const slam = enemyType('slammer', {
      stats: { detectionRadius: 12, attackRange: 3, attackCooldown: 5, turnSpeed: 20 },
      attacks: [{ id: 'slam', kind: 'area', damageScale: 1, range: 3, reach: 3, windup: 0.2, active: 0.1, recover: 0.3 }],
    });
    const f = createFight({ types: [slam] });
    const { ctx } = f;
    f.place(0, 0, 0);
    const colleague = target(9005, 'ally', 1.2, 1.2, 0.4);
    const vase = target(9006, 'neutral', -1.2, 1.4, 0.3);
    ctx.damage.registerTarget(colleague);
    ctx.damage.registerTarget(vase);
    const enemy = f.spawn('slammer', 0, 1.6, { alerted: true, facing: Math.PI });
    const other = f.spawn('slammer', 0.2, 3.4, { facing: Math.PI });
    other.setState('Stunned');
    f.until(() => f.events('damageDealt').length > 0, 240);
    f.ticks(10);
    const victims = f.events('damageDealt').filter((e) => e.payload.info.attacker?.id === enemy.id).map((e) => e.payload.info.target.id);
    expect(victims.filter((id) => id === ctx.player.id)).toHaveLength(1);
    expect(victims.filter((id) => id === colleague.id)).toHaveLength(1);
    expect(victims.filter((id) => id === vase.id)).toHaveLength(1);
    // Never its own side.
    expect(victims).not.toContain(other.id);
    f.dispose();
  });
});

// ---- line of attack -------------------------------------------------------------------------------

describe('melee needs a clear line (R2-F4)', () => {
  it('the counter glass stops a swing in both directions; open floor does not', () => {
    const f = createFight({ types: [enemyType('bag')] });
    const world = f.ctx.level!.collision;
    // Public side z -8.0, staff side z -10.0: the counter with its glass (z -8.8) lies between.
    expect(world.meleeClear(-6, -8.0, -6, -10.0)).toBe(false);
    expect(world.meleeClear(-6, -10.0, -6, -8.0)).toBe(false);
    expect(world.meleeClear(-6, -6.0, -6, -8.0)).toBe(true);
    f.dispose();
  });

  it('the hero cannot hit an Auditor on the other side of the glass, the same swing lands in the open', () => {
    const swing = (heroZ: number, bagZ: number): number => {
      const f = createFight({ types: [enemyType('bag')] });
      f.place(-6, heroZ, Math.PI);
      const bag = f.spawn('bag', -6, bagZ);
      f.game.scripted.press('attackLight');
      f.until(() => !f.ctx.player.combat.isAttacking && f.events('attackStarted').length > 0, 120);
      const hits = f.events('damageDealt').filter((e) => e.payload.info.target.id === bag.id).length;
      f.dispose();
      return hits;
    };
    expect(swing(-8.1, -9.9)).toBe(0);
    expect(swing(-4.0, -5.8)).toBe(1);
  });

  it('an Auditor behind the glass never swings through it: he walks round the counter first', () => {
    const f = createFight();
    const { ctx } = f;
    f.place(-6, -8.1, Math.PI);
    const thug = f.spawn('thug', -6, -9.95, { alerted: true, facing: 0 });
    const world = ctx.level!.collision;
    let throughGlass = 0;
    for (let i = 0; i < 300; i++) {
      f.ticks(1);
      if (thug.attackPhase !== 'none' && !world.meleeClear(thug.position.x, thug.position.z, ctx.player.position.x, ctx.player.position.z)) throughGlass++;
      // He needs about two seconds to get round the end of the counter; nothing may land before.
      if (i === 90) expect(ctx.player.stats.health).toBe(ctx.player.stats.get('maxHealth'));
    }
    expect(throughGlass).toBe(0);
    // He did come for the hero, the long way.
    expect(f.events('enemyAttackTelegraphed').length).toBeGreaterThan(0);
    expect(thug.position.z).toBeGreaterThan(-8.6);
    f.dispose();
  });
});

describe('enemies do not get stuck', () => {
  it('a thug a step away behind a column walks round it and attacks (R2-F2)', () => {
    const f = createFight();
    // Column at (5, -2.5), radius 0.67: the hero south of it, the thug north, 1.9 m apart.
    f.place(5, -1.55, Math.PI);
    const thug = f.spawn('thug', 5, -3.45, { alerted: true, facing: 0 });
    expect(thug.canSeeTarget).toBe(false);
    const startX = thug.position.x;
    const startZ = thug.position.z;
    const waited = f.until(() => f.events('enemyAttackTelegraphed').length > 0, 60 * 8);
    expect(waited).toBeGreaterThan(0);
    expect(Math.hypot(thug.position.x - startX, thug.position.z - startZ)).toBeGreaterThan(0.3);
    expect(thug.canReachTarget).toBe(true);
    f.dispose();
  });

  it('an Auditor pushed back out through the door comes in again by himself (R2-F7)', () => {
    const f = createFight();
    const { ctx } = f;
    const bounds = ctx.level!.def.bounds;
    const inside = (p: { x: number; z: number }): boolean => p.x >= bounds.minX && p.x <= bounds.maxX && p.z >= bounds.minZ && p.z <= bounds.maxZ;
    f.place(0, 0, 0);
    const thug = f.spawn('thug', 0, 0, { entryId: 'main-door', alerted: true });
    expect(inside(thug.position)).toBe(false);
    // He walks in through the main door.
    expect(f.until(() => inside(thug.position), 60 * 12)).toBeGreaterThan(0);
    // A blow sends him back out through the doorway while the hero is at the far end of the hall.
    f.place(-15, -4, 0);
    thug.addImpulse(0, 14, 0.4);
    expect(f.until(() => !inside(thug.position), 60)).toBeGreaterThan(0);
    // Nobody comes to fetch him: he has to return on his own.
    expect(f.until(() => inside(thug.position), 60 * 15)).toBeGreaterThan(0);
    f.ticks(60 * 3);
    expect(inside(thug.position)).toBe(true);
    f.dispose();
  });
});

describe('dash cancel is all or nothing (R2-F5)', () => {
  it('whenever a dash press shortens an attack, the dash happens and costs stamina', () => {
    for (const kind of ['attackLight', 'attackHeavy'] as const) {
      const run = (k: number): { ended: number; dashes: number; stamina: number } => {
        const f = createFight({ types: [enemyType('bag')] });
        const { ctx, game } = f;
        f.place(0, 0, 0);
        f.spawn('bag', 0, 1.3);
        f.ticks(2);
        game.scripted.press(kind);
        let ended = -1;
        for (let t = 0; t < 90; t++) {
          if (t === k) game.scripted.press('dash');
          f.ticks(1);
          if (ended < 0 && t > 0 && !ctx.player.combat.isAttacking) ended = t;
        }
        const result = { ended, dashes: f.events('playerDashed').length, stamina: ctx.player.stats.stamina };
        f.dispose();
        return result;
      };
      const normal = run(-1);
      expect(normal.dashes).toBe(0);
      for (let k = 0; k <= 40; k++) {
        const r = run(k);
        if (r.ended >= 0 && r.ended < normal.ended) {
          expect(r.dashes, `${kind}: dash pressed at step ${k} cut the attack at step ${r.ended}`).toBe(1);
          expect(r.stamina).toBeLessThan(100);
        }
      }
    }
  }, 60000);
});

describe('a lone enemy keeps the design cooldown; a group does not swing in step (PT-14)', () => {
  it('one thug: exactly attackCooldown between two wind-ups', () => {
    const f = createFight();
    const { ctx } = f;
    f.place(0, 0, 0);
    const thug = f.spawn('thug', 0, 1.8, { alerted: true, facing: Math.PI });
    f.until(() => {
      ctx.player.stats.heal(1000);
      return f.events('enemyAttackTelegraphed').length >= 2;
    }, 60 * 12);
    const starts = f.events('enemyAttackTelegraphed').filter((e) => e.payload.enemyId === thug.id);
    expect(starts.length).toBeGreaterThanOrEqual(2);
    expect((starts[1]?.tick ?? 0) - (starts[0]?.tick ?? 0)).toBe(Math.round(thug.stats.attackCooldown * 60));
    f.dispose();
  });

  it('several thugs: no two wind-ups start within the stagger time', () => {
    const f = createFight();
    const { ctx } = f;
    f.place(0, 0, 0);
    ctx.services.enemies.tokens.capacity = 4;
    for (const [x, z] of [[-1.5, 1.2], [1.5, 1.2], [0, 1.9], [0, -1.8]] as const) f.spawn('thug', x, z, { alerted: true, facing: yawTo(x, z, 0, 0) });
    for (let i = 0; i < 60 * 10; i++) {
      ctx.player.stats.heal(1000);
      f.ticks(1);
    }
    const ticks = f.events('enemyAttackTelegraphed').map((e) => e.tick);
    expect(ticks.length).toBeGreaterThan(4);
    const gap = Math.round(ctx.config.balance.enemyAttackStagger * 60);
    for (let i = 1; i < ticks.length; i++) expect((ticks[i] as number) - (ticks[i - 1] as number)).toBeGreaterThanOrEqual(gap - 1);
    f.dispose();
  });
});

describe('visual time, not rendered frames (R2-F6)', () => {
  it('a bolt does not spin while the game is paused', () => {
    const f = createFight();
    const { ctx, game } = f;
    f.place(0, 0, 0);
    ctx.services.projectiles.fire({ owner: null, team: 'enemy', x: -15, z: 5, dirX: 1, dirZ: 0, speed: 0.5, radius: 0.15, lifetime: 30, damage: 1 });
    const pool = (ctx.services.projectiles as unknown as { pool: Array<{ active: boolean; core: { rotation: { z: number } } }> }).pool;
    const bolt = pool.find((p) => p.active);
    expect(bolt).toBeDefined();
    if (!bolt) return;
    const spin = (frames: number, fps: number): number => {
      const before = bolt.core.rotation.z;
      for (let i = 0; i < frames; i++) game.frame(1 / fps);
      return bolt.core.rotation.z - before;
    };
    const at30 = spin(30, 30);
    const at120 = spin(120, 120);
    expect(at30).not.toBe(0);
    expect(at120).toBeCloseTo(at30, 3);
    ctx.state.pause();
    expect(spin(60, 60)).toBe(0);
    f.dispose();
  });
});

// ---- targeting ----------------------------------------------------------------------------------

describe('neutral stick: the hero turns to whoever stands next to him (PT-05)', () => {
  it('an enemy right behind is hit without touching the stick', () => {
    const f = createFight({ types: [enemyType('bag')] });
    const { ctx, game } = f;
    f.place(0, 0, 0);
    const behind = f.spawn('bag', 0, -1.5);
    game.scripted.press('attackLight');
    f.until(() => !ctx.player.combat.isAttacking && f.events('attackStarted').length > 0, 120);
    expect(f.events('damageDealt').some((e) => e.payload.info.target.id === behind.id)).toBe(true);
    f.dispose();
  });

  it('an enemy to the side inside the ring beats a farther one straight ahead', () => {
    const f = createFight({ types: [enemyType('bag')] });
    const { ctx, game } = f;
    f.place(0, 0, 0);
    const side = f.spawn('bag', 1.4, 0);
    const front = f.spawn('bag', 0, 3.6);
    game.scripted.press('attackLight');
    f.until(() => !ctx.player.combat.isAttacking && f.events('attackStarted').length > 0, 120);
    const hit = f.events('damageDealt').map((e) => e.payload.info.target.id);
    expect(hit).toContain(side.id);
    expect(hit).not.toContain(front.id);
    f.dispose();
  });
});

// ---- services that can be replaced -----------------------------------------------------------------

describe('enemy cues are handed over to the VFX service (R1-M4, R1-m1)', () => {
  it('a VFX module that handles "stunStars" draws them; the handle is stopped when the stun ends', () => {
    const f = createFight({ types: [enemyType('bag')] });
    const { ctx } = f;
    const vfx = new RecordingVfx(['stunStars', 'telegraph']);
    ctx.services.provide('vfx', vfx);
    const bag = f.spawn('bag', 0, 3);
    bag.stun(1.2);
    f.ticks(2);
    const stars = vfx.spawned.filter((s) => s.kind === 'stunStars');
    expect(stars).toHaveLength(1);
    expect(stars[0]?.opts?.attachTo).toBe(bag.rig.joints.head);
    expect(bag.rig.root.getObjectByName('dizzy-stars')?.visible ?? false).toBe(false);
    expect(stars[0]?.handle.stopped).toBe(false);
    f.ticks(90);
    expect(bag.aiState).not.toBe('Stunned');
    expect(stars[0]?.handle.stopped).toBe(true);
    f.dispose();
  });

  it('kinds the service does not handle stay with the built-in cue', () => {
    const f = createFight({ types: [enemyType('bag')] });
    const { ctx } = f;
    const vfx = new RecordingVfx(['telegraph']);
    ctx.services.provide('vfx', vfx);
    const bag = f.spawn('bag', 0, 3);
    bag.stun(1.2);
    f.ticks(2);
    expect(vfx.spawned.filter((s) => s.kind === 'stunStars')).toHaveLength(0);
    expect(bag.rig.root.getObjectByName('dizzy-stars')?.visible).toBe(true);
    f.dispose();
  });
});

describe('events the modules agreed on (R1-M2)', () => {
  it('visorJamChanged is published for every change of the jam, also with the visor off', () => {
    const f = createFight();
    const { ctx } = f;
    ctx.player.visor.setJammed('tech-1', true);
    ctx.player.visor.setJammed('tech-2', true);
    ctx.player.visor.setJammed('tech-1', false);
    ctx.player.visor.setJammed('tech-2', false);
    expect(f.events('visorJamChanged').map((e) => e.payload.jammed)).toEqual([true, false]);
    f.dispose();
  });

  it('a hurt colleague costs karma once per floor', () => {
    const f = createFight();
    const { ctx } = f;
    const before = ctx.run.karmaMultiplier;
    ctx.events.emit('colleagueHurt', { hostageId: 'teller-1', attackerId: ctx.player.id, applied: 5 });
    const after = ctx.run.karmaMultiplier;
    ctx.events.emit('colleagueHurt', { hostageId: 'teller-1', attackerId: ctx.player.id, applied: 5 });
    expect(after).toBeLessThanOrEqual(before);
    expect(ctx.run.karmaMultiplier).toBe(after);
    expect(f.events('karmaChanged').filter((e) => e.payload.reason.includes('teller-1'))).toHaveLength(after < before ? 1 : 0);
    expect(ctx.services.score.floorStats.badDeeds).toBe(1);
    f.dispose();
  });

  it('the reserved ids name every enemy and interactable the brief plans', () => {
    expect([...ENEMY_TYPE_IDS]).toEqual(['thug', 'gunner', 'brute', 'tech', 'chief']);
    const kinds: readonly string[] = INTERACTABLE_KINDS;
    for (const kind of ['coffee-machine', 'exit-lift', 'visor-pickup', 'medkit', 'extinguisher', 'cart', 'vent', 'laser-trap', 'disarm-panel', 'cash-bag']) {
      expect(kinds, kind).toContain(kind);
    }
  });
});

describe('settings are described by data and survive modules that are not loaded (R1-M3)', () => {
  it('a descriptor added by a module gets its default, is clamped, saved and loaded', () => {
    const storage = memoryStorage();
    const first = createFight({ storage, start: false });
    const key = 'testOnlyGain';
    expect(key in defaultSettings()).toBe(false); // its default lives in the descriptor alone
    first.ctx.registries.settings.register(
      defineSetting({ id: 'testOnlyGain', key, group: 'video', control: 'slider', labelKey: 'settings.testOnlyGain.label', defaultValue: 1, min: 0.5, max: 2, step: 0.1 }),
      'test',
    );
    first.ctx.settings.useDescriptors(first.ctx.registries.settings);
    expect(first.ctx.settings.get(key)).toBe(1);
    expect(first.ctx.settings.all().testOnlyGain).toBe(1);
    first.ctx.settings.set(key, 9);
    expect(first.ctx.settings.get(key)).toBe(2);
    first.dispose();

    // The next start does not load that module: the value must still be in the save afterwards.
    const second = createFight({ storage, start: false });
    second.ctx.settings.set('masterVolume', 0.3);
    second.dispose();
    const third = createFight({ storage, start: false });
    expect((third.ctx.save.data.settings as unknown as Record<string, unknown>).testOnlyGain).toBe(2);
    expect(third.ctx.settings.get('masterVolume')).toBeCloseTo(0.3, 6);
    third.dispose();
  });

  it('every built-in setting has a descriptor with a label in all three languages', () => {
    const f = createFight({ start: false });
    const { ctx } = f;
    const described = ctx.registries.settings.all();
    expect(described.length).toBeGreaterThanOrEqual(10);
    for (const d of described) {
      for (const lang of ['ru', 'en', 'uz'] as const) {
        ctx.loc.setLang(lang);
        expect(ctx.loc.has(d.labelKey), `${d.id} label in ${lang}`).toBe(true);
      }
    }
    f.dispose();
  });
});

describe('waves can be replaced for a floor (R1-B1)', () => {
  it('load() overrides the floor list until the floor is unloaded', () => {
    const f = createFight();
    const { ctx } = f;
    const own: WaveDefinition[] = [{ id: 'only', startDelay: 0, groups: [{ enemyType: 'thug', count: 1, entry: 'main-door', interval: 0.5 }] }];
    ctx.services.waves.load(own);
    expect(ctx.services.waves.waves.map((w) => w.id)).toEqual(['only']);
    ctx.services.waves.load(null);
    expect(ctx.services.waves.waves.map((w) => w.id)).toEqual(ctx.level!.def.waves.map((w) => w.id));
    ctx.services.waves.load(own);
    f.game.loadFloor('lobby');
    expect(ctx.services.waves.waves.map((w) => w.id)).toEqual(ctx.level!.def.waves.map((w) => w.id));
    f.dispose();
  });
});

describe('registries', () => {
  it('no registry folder picks up plugins, helpers, tests or type files (R1-m2)', () => {
    const source = readFileSync(resolve(__dirname, '../../src/core/registries.ts'), 'utf8');
    const globs = [...source.matchAll(/import\.meta\.glob\(([\s\S]*?)\{\s*eager/g)].map((m) => m[1] ?? '');
    expect(globs.length).toBeGreaterThan(5);
    for (const g of globs) {
      // The plugin glob itself is the one place that wants *.plugin.ts.
      if (g.includes("'../**/*.plugin.ts'")) continue;
      for (const excluded of ['!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts']) expect(g, g.trim().slice(0, 80)).toContain(excluded);
    }
  });

  it('an optional placement of a kind nobody registered is skipped; a required one fails the build (R1-m5)', () => {
    const f = createFight({ start: false });
    const { ctx, game } = f;
    const lobby = ctx.registries.floors.require('lobby');
    const withOptional = { ...arenaFloor(lobby, 'arena-optional', {}), interactables: [...lobby.interactables, { id: 'later', kind: 'not-made-yet', x: 0, z: 0, optional: true }] };
    const withRequired = { ...arenaFloor(lobby, 'arena-required', {}), interactables: [...lobby.interactables, { id: 'now', kind: 'not-made-yet', x: 0, z: 0 }] };
    ctx.registries.floors.register(withOptional, 'test');
    ctx.registries.floors.register(withRequired, 'test');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(() => game.loadFloor('arena-optional')).not.toThrow();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('not-made-yet'))).toBe(true);
    // The level check does not call the placement that was left out a defect.
    expect(ctx.level?.getInteractable('later')).toBeUndefined();
    expect(validateLevel(ctx.level!).filter((p) => p.includes('"later"'))).toEqual([]);
    expect(() => game.loadFloor('arena-required')).toThrow(/not-made-yet/);
    f.dispose();
  });

  it('the shipped interactables and the stand-in screens give way to a real one with the same id', () => {
    const f = createFight({ start: false });
    const { ctx } = f;
    for (const id of ['coffee-machine', 'exit-lift']) {
      const entry = ctx.registries.interactables.get(id);
      expect(entry, id).toBeDefined();
      expect(entry?.priority, id).toBe(-100);
    }
    f.dispose();
  });
});

describe('floor to floor (R1-m3)', () => {
  it('startRun keeps health and charge when asked, and refills them otherwise', () => {
    const f = createFight();
    const { ctx, game } = f;
    ctx.player.stats.damage(40);
    const hurt = ctx.player.stats.health;
    game.startRun({ floorId: 'lobby', state: 'ActionMode', keepVitals: true });
    expect(ctx.player.stats.health).toBe(hurt);
    game.startRun({ floorId: 'lobby', state: 'ActionMode' });
    expect(ctx.player.stats.health).toBe(ctx.player.stats.get('maxHealth'));
    f.dispose();
  });
});

// ---- enemies that are not people ----------------------------------------------------------------

describe('custom enemy bodies (R1-m7)', () => {
  it('createBody replaces the humanoid: its root is in the scene, the rig body is hidden, dispose runs on despawn', () => {
    const made: Array<EnemyBody & { disposed: boolean; opacity: number; updates: number }> = [];
    const drone = enemyType('test-drone', {
      createBody: () => {
        const body = {
          root: new THREE.Group(),
          disposed: false,
          opacity: 1,
          updates: 0,
          update(): void {
            body.updates++;
          },
          setOpacity(o: number): void {
            body.opacity = o;
          },
          dispose(): void {
            body.disposed = true;
          },
        };
        body.root.name = 'drone-body';
        made.push(body);
        return body;
      },
    });
    const f = createFight({ types: [drone] });
    const enemy = f.spawn('test-drone', 0, 4);
    expect(made).toHaveLength(1);
    const body = made[0];
    expect(body?.root.parent).toBe(enemy.rig.root);
    const skinned = enemy.rig.root.getObjectByName('body');
    expect(skinned?.visible).toBe(false);
    f.game.frame(FIXED_DT);
    expect(body?.updates).toBeGreaterThan(0);
    enemy.despawn();
    expect(body?.disposed).toBe(true);
    f.dispose();
  });
});

// ---- rig and camera ------------------------------------------------------------------------------

describe('character rig', () => {
  const rigFor = (): CharacterRig => new CharacterFactory().create({ ...AUDITOR_APPEARANCE, held: 'bat' });

  it('the whole body is one skinned mesh: an Auditor costs a handful of draw calls (PT-07)', () => {
    const rig = rigFor();
    let skinned = 0;
    let meshes = 0;
    rig.root.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned++;
      if ((o as THREE.Mesh).isMesh && o.visible) meshes++;
    });
    expect(skinned).toBe(1);
    expect(meshes).toBeLessThanOrEqual(5);
    rig.dispose();
  });

  it('one long frame ends in the same pose as many short ones: the fall carries on into lying', () => {
    const long = rigFor();
    const short = rigFor();
    long.play('knockDown', { restart: true });
    short.play('knockDown', { restart: true });
    long.update(2);
    for (let i = 0; i < 120; i++) short.update(1 / 60);
    const pitch = (rig: CharacterRig): number => rig.root.getObjectByName('pivot')?.rotation.x ?? 0;
    expect(long.current).toBe('lying');
    expect(short.current).toBe('lying');
    expect(pitch(short)).toBeCloseTo(-Math.PI / 2, 3);
    expect(pitch(long)).toBeCloseTo(-Math.PI / 2, 3);
    long.dispose();
    short.dispose();
  });

  it('Auditors wear a dark suit with one saturated band (PT-03)', () => {
    const luminance = (hex: number): number => {
      const c = new THREE.Color(hex);
      return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    };
    expect(luminance(AUDITOR_APPEARANCE.top ?? 0xffffff)).toBeLessThan(0.06);
    const band = new THREE.Color(AUDITOR_APPEARANCE.band ?? 0);
    const hsl = { h: 0, s: 0, l: 0 };
    band.getHSL(hsl);
    expect(hsl.s).toBeGreaterThan(0.8);
  });
});

describe('camera', () => {
  it('combat framing blends in next to an enemy and out again; it never rises above the floor limit (PT-01)', () => {
    const f = createFight({ types: [enemyType('bag')] });
    const { ctx } = f;
    f.place(0, 0, 0);
    f.ticks(30);
    const idle = ctx.camera.describe();
    expect(idle.combat).toBe(0);
    const bag = f.spawn('bag', 0.6, 2.5);
    f.ticks(90);
    const fight = ctx.camera.describe();
    expect(fight.combat).toBe(1);
    expect(fight.position.y).toBeGreaterThan(idle.position.y + 0.2);
    // Over the shoulder: the camera is no longer on the line through the hero and the target.
    expect(Math.abs(fight.position.x)).toBeGreaterThan(0.5);
    const limit = ctx.level!.def.surfaces.cameraHeight ?? Infinity;
    expect(fight.position.y).toBeLessThanOrEqual(limit + 1e-6);
    bag.despawn();
    f.ticks(120);
    expect(ctx.camera.describe().combat).toBe(0);
    f.dispose();
  });

  it('pressed against a wall the camera rises and the hero fades instead of filling the frame (PT-08)', () => {
    const f = createFight();
    const { ctx } = f;
    f.place(0, 0, 0);
    f.ticks(20);
    expect(ctx.camera.subjectOpacity).toBe(1);
    // Back to the west wall, looking into the hall: the camera has 1.4 m behind him.
    f.place(-18.6, 2, Math.PI / 2);
    f.ticks(60);
    const squeezed = ctx.camera.describe();
    expect(squeezed.distance).toBeLessThan(2);
    expect(squeezed.position.y - squeezed.target.y).toBeGreaterThan(0.6 * squeezed.distance);
    expect(ctx.camera.subjectOpacity).toBeLessThan(1);
    expect(ctx.camera.subjectOpacity).toBeGreaterThanOrEqual(0.3);
    f.dispose();
  });

  it('plant foliage and hanging lamps are camera obstacles that nobody walks into', () => {
    const f = createFight();
    const world = f.ctx.level!.collision;
    const foliage = world.statics.filter((c) => c.tag === 'plant-foliage');
    const lamps = world.statics.filter((c) => c.tag === 'lamp');
    expect(foliage.length).toBeGreaterThan(5);
    expect(lamps.length).toBeGreaterThan(5);
    for (const c of [...foliage, ...lamps]) expect(c.layers).toBe(CollisionLayer.Camera);
    // From the bottom of the lamp up: nothing a walking character could touch.
    for (const c of lamps) expect(c.y0).toBeGreaterThan(2.5);
    f.dispose();
  });

  it('a tall screen keeps the camera far rather than steep where the room is low (PT-16)', () => {
    const wide = new CameraRig(16 / 9);
    const tall = new CameraRig(390 / 844);
    const hero = { position: { x: 0, z: 0 }, facing: 0 };
    for (const rig of [wide, tall]) {
      rig.setWorld(null, 7, 4.8);
      rig.follow(hero as never, 0);
      for (let i = 0; i < 60; i++) rig.fixedUpdate(FIXED_DT, 0, 0, 0);
    }
    expect(tall.describe().distance).toBeGreaterThan(wide.describe().distance + 0.5);
    expect(tall.describe().position.y).toBeLessThanOrEqual(4.8 + 1e-6);
  });
});

// ---- presets -----------------------------------------------------------------------------------

describe('automatic quality', () => {
  it('steps down after three slow seconds, not on a stall and not while shaders settle (PT-23)', () => {
    const g = new QualityGovernor({ minFps: 25, window: 3, settle: 2 });
    let stepped = false;
    // Two seconds of settling at 10 fps are ignored.
    for (let i = 0; i < 20; i++) stepped = g.sample(0.1) || stepped;
    expect(stepped).toBe(false);
    // A tab switch is not a frame rate.
    expect(g.sample(0.25)).toBe(false);
    let frames = 0;
    while (!g.sample(0.1) && frames < 100) frames++;
    expect(frames * 0.1).toBeGreaterThanOrEqual(2.9);
    expect(frames * 0.1).toBeLessThan(4);
    // A healthy frame rate never steps down.
    const fine = new QualityGovernor();
    let down = false;
    for (let i = 0; i < 60 * 20; i++) down = fine.sample(1 / 60) || down;
    expect(down).toBe(false);
    expect(cheaperPreset('high')).toBe('medium');
    expect(cheaperPreset('medium')).toBe('low');
    expect(cheaperPreset('low')).toBeNull();
  });
});

describe('two-level interface', () => {
  it('the combo counter belongs to the visor view (PT-19)', () => {
    expect(comboCounter.visorOnly).toBe(true);
    expect(comboCounter.priority).toBe(-100);
  });
});

describe('a knocked-out body lies on free floor (PT-20)', () => {
  /** Free floor behind a body, metres, up to its length. */
  const BODY = 1.8;
  function roomBehind(f: ReturnType<typeof createFight>, x: number, z: number, facing: number): number {
    const hit = { distance: 0, x: 0, z: 0, normalX: 0, normalZ: 0, collider: null };
    const world = f.ctx.level?.collision;
    if (!world) return 0;
    return world.raycast(x, z, -Math.sin(facing), -Math.cos(facing), BODY, CollisionLayer.Move, hit as never, 0.2) ? hit.distance : BODY;
  }

  it('with his back to a wall he turns before falling; in the open he falls straight back', () => {
    const f = createFight({ types: [enemyType('bag')] });
    // West wall of the lobby is at x = -20: 0.9 m behind an enemy who faces east at x = -19.1.
    const EAST = Math.PI / 2;
    const cornered = f.spawn('bag', -19.1, 0, { facing: EAST });
    const open = f.spawn('bag', 0, 3, { facing: EAST });
    expect(roomBehind(f, -19.1, 0, EAST)).toBeLessThan(BODY - 0.3);
    cornered.knockOut('test');
    open.knockOut('test');
    f.ticks(2);
    expect(cornered.facing).not.toBeCloseTo(EAST, 3);
    expect(roomBehind(f, cornered.position.x, cornered.position.z, cornered.facing)).toBeGreaterThanOrEqual(BODY - 1e-6);
    expect(open.facing).toBeCloseTo(EAST, 6);
    f.dispose();
  });
});
