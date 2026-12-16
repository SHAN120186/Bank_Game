import { describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../src/core/EventBus';
import '../../src/core/events';
import { GameStateManager } from '../../src/core/GameStateManager';
import { FIXED_DT, FixedLoop } from '../../src/core/Loop';
import { Registry } from '../../src/core/Registry';
import { Rng } from '../../src/core/Rng';
import { StateMachine } from '../../src/core/StateMachine';
import { SystemManager, SystemOrder } from '../../src/core/Systems';
import { Services } from '../../src/core/GameContext';
import { NullAudio } from '../../src/core/services';
import { angleDelta, approach, approachAngle, dirToYaw, wrapAngle, yawToDir } from '../../src/core/types';

describe('EventBus', () => {
  it('delivers in subscription order and supports once/off/disposers', () => {
    const bus = new EventBus();
    const seen: string[] = [];
    const offA = bus.on('playerSprintChanged', (p) => seen.push(`a${p.sprinting}`));
    bus.once('playerSprintChanged', (p) => seen.push(`once${p.sprinting}`));
    const b = (p: { sprinting: boolean }): number => seen.push(`b${p.sprinting}`);
    bus.on('playerSprintChanged', b);
    bus.emit('playerSprintChanged', { sprinting: true });
    expect(seen).toEqual(['atrue', 'oncetrue', 'btrue']);
    offA();
    offA();
    bus.off('playerSprintChanged', b);
    bus.emit('playerSprintChanged', { sprinting: false });
    expect(seen).toHaveLength(3);
    expect(bus.listenerCount('playerSprintChanged')).toBe(0);
  });

  it('a throwing handler is reported and does not stop the others', () => {
    const bus = new EventBus();
    const errors: string[] = [];
    bus.onError = (name) => errors.push(name);
    let reached = false;
    bus.on('floorUnloading', () => {
      throw new Error('boom');
    });
    bus.on('floorUnloading', () => {
      reached = true;
    });
    bus.emit('floorUnloading', { floorId: 'x' });
    expect(reached).toBe(true);
    expect(errors).toEqual(['floorUnloading']);
  });

  it('is safe to subscribe and unsubscribe during delivery', () => {
    const bus = new EventBus();
    let late = 0;
    let second = 0;
    const offSecond = bus.on('floorUnloading', () => second++);
    bus.on('floorUnloading', () => {
      offSecond();
      bus.on('floorUnloading', () => late++);
    });
    bus.emit('floorUnloading', { floorId: 'x' });
    expect(late).toBe(0);
    bus.emit('floorUnloading', { floorId: 'x' });
    expect(late).toBe(1);
    expect(second).toBe(1);
  });

  it('onAny observes every event and clear() removes everything', () => {
    const bus = new EventBus();
    const names: string[] = [];
    const off = bus.onAny((name) => names.push(name));
    bus.emit('floorUnloading', { floorId: 'a' });
    bus.emit('playerSprintChanged', { sprinting: true });
    off();
    bus.emit('floorUnloading', { floorId: 'a' });
    expect(names).toEqual(['floorUnloading', 'playerSprintChanged']);
    bus.on('floorUnloading', () => names.push('x'));
    bus.clear();
    bus.emit('floorUnloading', { floorId: 'a' });
    expect(names).toHaveLength(2);
  });
});

describe('StateMachine', () => {
  it('runs enter/update/exit, tracks time and previous state', () => {
    const log: string[] = [];
    const fsm = new StateMachine<'idle' | 'run', { n: number }>({ n: 0 });
    fsm.add('idle', {
      enter: (_o, from) => log.push(`enter idle from ${from}`),
      exit: (_o, to) => log.push(`exit idle to ${to}`),
      update: (o, dt) => {
        o.n += dt;
      },
    });
    fsm.add('run', { enter: (_o, from) => log.push(`enter run from ${from}`) });
    expect(fsm.started).toBe(false);
    expect(() => fsm.current).toThrow();
    fsm.start('idle');
    fsm.update(0.5);
    fsm.update(0.25);
    expect(fsm.timeInState).toBe(0.75);
    expect(fsm.owner.n).toBe(0.75);
    expect(fsm.transition('run')).toBe(true);
    expect(fsm.current).toBe('run');
    expect(fsm.previous).toBe('idle');
    expect(fsm.timeInState).toBe(0);
    expect(log).toEqual(['enter idle from null', 'exit idle to run', 'enter run from idle']);
  });

  it('honours guards', () => {
    const fsm = new StateMachine<'a' | 'b' | 'c'>(undefined);
    fsm.add('a', { canExit: (_o, to) => to !== 'c' });
    fsm.add('b', { canEnter: (_o, from) => from === 'a' });
    fsm.add('c', {});
    fsm.start('a');
    expect(fsm.canTransition('c')).toBe(false);
    expect(fsm.transition('c')).toBe(false);
    expect(fsm.transition('b')).toBe(true);
    fsm.guard = () => false;
    expect(fsm.transition('c')).toBe(false);
    expect(fsm.current).toBe('b');
  });

  it('queues a transition requested from inside enter()', () => {
    const order: string[] = [];
    const fsm = new StateMachine<'a' | 'b' | 'c'>(undefined);
    fsm.onTransition = (from, to) => order.push(`${from}>${to}`);
    fsm.add('a', {});
    fsm.add('b', { enter: (_o, _f, m) => void m.transition('c') });
    fsm.add('c', {});
    fsm.start('a');
    fsm.transition('b');
    expect(fsm.current).toBe('c');
    expect(order).toEqual(['null>a', 'a>b', 'b>c']);
  });

  it('throws on unknown states', () => {
    const fsm = new StateMachine<'a' | 'b'>(undefined);
    fsm.add('a', {});
    expect(() => fsm.start('b')).toThrow(/unknown state/);
  });
});

describe('GameStateManager', () => {
  it('publishes gameStateChanged and tracks pause/resume', () => {
    const bus = new EventBus();
    const changes: string[] = [];
    bus.on('gameStateChanged', (e) => changes.push(`${e.from}>${e.to}`));
    const gsm = new GameStateManager(bus);
    expect(gsm.current).toBe('MainMenu');
    expect(gsm.started).toBe(false);
    gsm.start();
    expect(gsm.isSimulating).toBe(false);
    expect(gsm.pause()).toBe(false);
    expect(gsm.set('ActionMode')).toBe(true);
    expect(gsm.set('ActionMode')).toBe(false);
    expect(gsm.isSimulating).toBe(true);
    expect(gsm.pause()).toBe(true);
    expect(gsm.isPaused).toBe(true);
    expect(gsm.pausedFrom).toBe('ActionMode');
    expect(gsm.isSimulating).toBe(false);
    expect(gsm.resume()).toBe(true);
    expect(gsm.current).toBe('ActionMode');
    gsm.set('BankRoutine');
    gsm.togglePause();
    gsm.togglePause();
    expect(gsm.current).toBe('BankRoutine');
    expect(changes).toEqual([
      'null>MainMenu',
      'MainMenu>ActionMode',
      'ActionMode>Paused',
      'Paused>ActionMode',
      'ActionMode>BankRoutine',
      'BankRoutine>Paused',
      'Paused>BankRoutine',
    ]);
  });

  it('forwards the payload and forgets the resume target when leaving Paused another way', () => {
    const bus = new EventBus();
    let payload: unknown = null;
    bus.on('gameStateChanged', (e) => {
      payload = e.payload;
    });
    const gsm = new GameStateManager(bus);
    gsm.start();
    gsm.set('ActionMode');
    gsm.pause();
    gsm.set('MainMenu', { reason: 'quit' });
    expect(payload).toEqual({ reason: 'quit' });
    expect(gsm.pausedFrom).toBeNull();
    expect(gsm.resume()).toBe(false);
    gsm.tick(0.5);
    expect(gsm.timeInState).toBe(0.5);
    expect(gsm.is('MainMenu')).toBe(true);
    expect(gsm.isAnyOf('GameOver', 'MainMenu')).toBe(true);
  });
});

describe('FixedLoop', () => {
  it('runs at 60 Hz regardless of the frame rate', () => {
    let steps = 0;
    const loop = new FixedLoop({ step: () => steps++ });
    expect(loop.fixedDt).toBe(FIXED_DT);
    for (let i = 0; i < 144; i++) loop.advance(1 / 144);
    expect(steps).toBe(60);
    steps = 0;
    const slow = new FixedLoop({ step: () => steps++ });
    for (let i = 0; i < 30; i++) slow.advance(1 / 30);
    expect(steps).toBe(60);
    expect(slow.tick).toBe(60);
    expect(slow.simTime).toBeCloseTo(1, 9);
  });

  it('clamps catch-up after a stall', () => {
    let steps = 0;
    const loop = new FixedLoop({ step: () => steps++, maxStepsPerAdvance: 5 });
    expect(loop.advance(10)).toBe(5);
    expect(steps).toBe(5);
    expect(loop.alpha).toBeLessThan(1);
  });

  it('stepSeconds is synchronous and exact; halt() stops early', () => {
    let steps = 0;
    const loop = new FixedLoop({
      step: () => {
        steps++;
        if (steps === 10) loop.halt();
      },
    });
    expect(loop.stepSeconds(1)).toBe(10);
    expect(loop.stepSeconds(0.5)).toBe(30);
    expect(loop.stepTicks(3)).toBe(3);
    expect(loop.tick).toBe(43);
  });

  it('timeScale 0 freezes, alpha reports the remainder', () => {
    let steps = 0;
    const loop = new FixedLoop({ step: () => steps++ });
    loop.timeScale = 0;
    loop.advance(1);
    expect(steps).toBe(0);
    loop.timeScale = 1;
    loop.advance(FIXED_DT * 1.5);
    expect(steps).toBe(1);
    expect(loop.alpha).toBeCloseTo(0.5, 6);
    loop.resetAccumulator();
    expect(loop.alpha).toBe(0);
  });
});

describe('Rng', () => {
  it('is deterministic for a seed and differs between seeds', () => {
    const a = new Rng(1234);
    const b = new Rng(1234);
    const c = new Rng(1235);
    const sa = Array.from({ length: 20 }, () => a.next());
    const sb = Array.from({ length: 20 }, () => b.next());
    const sc = Array.from({ length: 20 }, () => c.next());
    expect(sa).toEqual(sb);
    expect(sa).not.toEqual(sc);
    for (const v of sa) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('string seeds, state save/restore and reseed', () => {
    const a = new Rng('free-teller');
    expect(a.seed).toBe(Rng.hash('free-teller'));
    a.next();
    const state = a.getState();
    const next = [a.next(), a.next()];
    a.setState(state);
    expect([a.next(), a.next()]).toEqual(next);
    a.reseed('free-teller');
    const first = a.next();
    expect(new Rng('free-teller').next()).toBe(first);
  });

  it('helpers stay in range', () => {
    const r = new Rng(7);
    for (let i = 0; i < 500; i++) {
      const n = r.int(2, 5);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(5);
      const f = r.range(-1, 1);
      expect(f).toBeGreaterThanOrEqual(-1);
      expect(f).toBeLessThan(1);
    }
    expect(r.chance(0)).toBe(false);
    expect(r.chance(1)).toBe(true);
    expect([10, 20, 30]).toContain(r.pick([10, 20, 30]));
    expect(() => r.pick([])).toThrow();
    expect(r.shuffle([1, 2, 3, 4, 5]).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(r.weightedIndex([0, 0, 3])).toBe(2);
    expect(() => r.weightedIndex([0, 0])).toThrow();
  });

  it('fork does not share the sequence', () => {
    const a = new Rng(5);
    const b = new Rng(5);
    const fa = a.fork('loot');
    const fb = b.fork('loot');
    expect(fa.next()).toBe(fb.next());
    expect(a.next()).toBe(b.next());
    expect(new Rng(5).fork('loot').next()).not.toBe(new Rng(5).fork('waves').next());
  });
});

describe('Registry', () => {
  interface Def {
    id: string;
    priority?: number;
    order?: number;
    v: number;
  }

  it('registers modules by default export (single or array) and sorts by order then id', () => {
    const reg = new Registry<Def>('thing').registerModules({
      './b.ts': { default: { id: 'b', v: 2, order: 5 } },
      './a.ts': { default: [{ id: 'a', v: 1, order: 5 }, { id: 'z', v: 3, order: -1 }] },
      './helper.ts': { somethingElse: 1 },
    });
    expect(reg.ids()).toEqual(['z', 'a', 'b']);
    expect(reg.size).toBe(3);
    expect(reg.require('a').v).toBe(1);
    expect(() => reg.require('nope')).toThrow(/unknown id "nope"/);
    expect(reg.get('nope')).toBeUndefined();
  });

  it('higher priority wins; equal priority: later wins with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = new Registry<Def>('thing');
    expect(reg.register({ id: 'menu', v: 1, priority: -100 }, 'placeholder')).toBe(true);
    expect(reg.register({ id: 'menu', v: 2 }, 'real')).toBe(true);
    expect(reg.get('menu')?.v).toBe(2);
    expect(reg.register({ id: 'menu', v: 3, priority: -100 }, 'placeholder again')).toBe(false);
    expect(reg.get('menu')?.v).toBe(2);
    expect(warn).not.toHaveBeenCalled();
    reg.register({ id: 'menu', v: 4 }, 'other');
    expect(reg.get('menu')?.v).toBe(4);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    expect(reg.unregister('menu')).toBe(true);
    expect(reg.has('menu')).toBe(false);
    expect(() => reg.register({ v: 1 } as unknown as Def)).toThrow(/no string id/);
  });
});

describe('SystemManager', () => {
  it('updates in order, replaces by id and isolates failures', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const calls: string[] = [];
    const systems = new SystemManager();
    systems.add({ id: 'late', fixedUpdate: () => calls.push('late') });
    systems.add({ id: 'ai', order: SystemOrder.AI, fixedUpdate: () => calls.push('ai') });
    systems.add({
      id: 'broken',
      order: SystemOrder.Combat,
      fixedUpdate: () => {
        throw new Error('nope');
      },
    });
    const off = systems.add({ id: 'player', order: SystemOrder.Player, fixedUpdate: () => calls.push('player') });
    systems.fixedUpdate(FIXED_DT);
    systems.fixedUpdate(FIXED_DT);
    expect(calls).toEqual(['player', 'ai', 'late', 'player', 'ai', 'late']);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
    systems.add({ id: 'ai', order: SystemOrder.AI, fixedUpdate: () => calls.push('ai2'), snapshot: () => ({ n: 1 }) });
    off();
    calls.length = 0;
    systems.fixedUpdate(FIXED_DT);
    expect(calls).toEqual(['ai2', 'late']);
    expect(systems.snapshot()).toEqual({ ai: { n: 1 } });
    expect(systems.get('ai')).toBeDefined();
    expect(systems.remove('missing')).toBe(false);
  });
});

describe('Services', () => {
  it('ships harmless defaults and swaps implementations', () => {
    const services = new Services();
    expect(() => services.audio.play('ui.click')).not.toThrow();
    expect(() => services.vfx.spawn('hitSpark', { x: 0, y: 0, z: 0 })).not.toThrow();
    expect(services.enemies.aliveCount).toBe(0);
    expect(services.waves.waveCount).toBe(0);
    const marker = services.arMarkers.add({ kind: 'exit', anchor: { x: 1, y: 2, z: 3 }, offsetY: 1 });
    expect(services.arMarkers.list()).toHaveLength(1);
    expect(services.arMarkers.list()[0]?.position).toEqual({ x: 1, y: 3, z: 3 });
    marker.remove();
    expect(services.arMarkers.list()).toHaveLength(0);

    let disposed = false;
    class Probe extends NullAudio {
      played: string[] = [];
      override play(id: string): void {
        this.played.push(id);
      }
      override dispose(): void {
        disposed = true;
      }
    }
    const first = new Probe();
    services.provide('audio', first);
    services.audio.play('ui.click');
    expect(first.played).toEqual(['ui.click']);
    services.provide('audio', new NullAudio());
    expect(disposed).toBe(true);
    expect(services.has('audio')).toBe(true);
    expect(services.get('audio')).toBe(services.audio);
  });
});

describe('angle helpers', () => {
  it('yaw 0 faces +Z, positive turns to +X', () => {
    const d = yawToDir(0, { x: 0, z: 0 });
    expect(d.x).toBeCloseTo(0, 12);
    expect(d.z).toBeCloseTo(1, 12);
    const e = yawToDir(Math.PI / 2, { x: 0, z: 0 });
    expect(e.x).toBeCloseTo(1, 12);
    expect(e.z).toBeCloseTo(0, 12);
    expect(dirToYaw(1, 0)).toBeCloseTo(Math.PI / 2, 12);
    expect(dirToYaw(0, -1)).toBeCloseTo(Math.PI, 12);
  });

  it('wraps and approaches by the short way', () => {
    expect(wrapAngle(Math.PI * 3)).toBeCloseTo(Math.PI, 12);
    expect(angleDelta(3, -3)).toBeCloseTo(Math.PI * 2 - 6, 12);
    expect(approachAngle(3, -3, 0.1)).toBeCloseTo(3.1, 12);
    expect(approachAngle(0, 0.05, 0.1)).toBe(0.05);
    expect(approach(0, 10, 3)).toBe(3);
    expect(approach(10, 0, 30)).toBe(0);
  });
});
