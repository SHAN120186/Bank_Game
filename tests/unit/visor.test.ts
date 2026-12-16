import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NullARMarkers, NullVisorFX, type VisorFxTransition } from '../../src/core/services';
import { createFight, memoryStorage, type Fight } from './_fight';

/** TZ VisorSystem: >= 10 energy to switch on, drains 8.5/s, regenerates 5/s while off, switches itself off at 0. */
describe('VisorSystem', () => {
  let f: Fight;
  beforeEach(() => {
    f = createFight({ seed: 2, visor: false });
    f.place(0, 0, 0);
    f.clearLog();
  });
  afterEach(() => f.dispose());

  const energy = (): number => f.ctx.player.stats.visorEnergy;

  it('ownership: without the visor the button does nothing; the debug flag grants it at the start of a run', () => {
    const ctx = f.ctx;
    const visor = ctx.player.visor;
    expect(visor.hasVisor).toBe(false);
    expect(visor.canActivate()).toBe(false);
    f.game.scripted.press('visor');
    f.ticks(3);
    expect(visor.isActive).toBe(false);
    expect(visor.toggle()).toBe(false);
    expect(f.events('visorToggled')).toHaveLength(0);

    ctx.services.flow.grantVisorAtStart = true;
    ctx.services.flow.restartFloor();
    expect(visor.hasVisor).toBe(true);
    // The debug grant is for this session only: the save still says "not found yet".
    expect(ctx.save.data.profile.hasVisor).toBe(false);
    f.game.scripted.press('visor');
    f.ticks(2);
    expect(visor.isActive).toBe(true);

    visor.revoke();
    expect(visor.hasVisor).toBe(false);
    expect(visor.isActive).toBe(false);
    visor.grant();
    expect(ctx.save.data.profile.hasVisor).toBe(true);
  });

  it('a found visor is remembered by the save profile', () => {
    const storage = memoryStorage();
    const first = createFight({ storage, visor: false });
    first.ctx.player.visor.grant();
    first.dispose();
    const second = createFight({ storage, visor: false });
    expect(second.ctx.player.visor.hasVisor).toBe(true);
    second.dispose();
  });

  it('drains 8.5 per second while on and publishes visorToggled', () => {
    const ctx = f.ctx;
    ctx.player.visor.grant(false);
    f.game.scripted.press('visor');
    f.ticks(1);
    expect(ctx.player.visor.isActive).toBe(true);
    expect(ctx.player.stats.isVisorActive).toBe(true);
    expect(f.events('visorToggled').map((e) => e.payload)).toEqual([{ active: true, reason: 'player', energy: 100 }]);
    const start = energy();
    f.ticks(120);
    expect(start - energy()).toBeCloseTo(17, 6);
    f.ticks(60);
    expect(start - energy()).toBeCloseTo(25.5, 6);
  });

  it('switches itself off at 0 energy after 100 / 8.5 seconds', () => {
    const ctx = f.ctx;
    ctx.player.visor.grant(false);
    f.game.scripted.press('visor');
    f.ticks(1);
    const onTick = f.last('visorToggled')!.tick;
    f.until(() => !ctx.player.visor.isActive, 1000);
    const off = f.last('visorToggled')!;
    expect(off.payload).toEqual({ active: false, reason: 'energyEmpty', energy: 0 });
    expect((off.tick - onTick) / 60).toBeCloseTo(100 / 8.5, 1);
    expect(ctx.player.stats.isVisorActive).toBe(false);
    expect(energy()).toBe(0);
  });

  it('regenerates 5 per second while off and needs at least 10 to switch on again', () => {
    const ctx = f.ctx;
    const visor = ctx.player.visor;
    visor.grant(false);
    ctx.player.stats.drainVisorEnergy(100);
    expect(energy()).toBe(0);
    f.ticks(60);
    expect(energy()).toBeCloseTo(5, 6);
    // 9.5 energy: refused, by the button and by code.
    f.ticks(54);
    expect(energy()).toBeCloseTo(9.5, 6);
    f.game.scripted.press('visor');
    f.ticks(1);
    expect(visor.isActive).toBe(false);
    expect(visor.canActivate()).toBe(false);
    expect(visor.setActive(true)).toBe(false);
    expect(f.events('visorToggled')).toHaveLength(0);
    // 10 energy: allowed.
    f.ticks(5);
    expect(energy()).toBeCloseTo(10, 6);
    expect(visor.canActivate()).toBe(true);
    f.game.scripted.press('visor');
    f.ticks(1);
    expect(visor.isActive).toBe(true);
    // Switched off by hand: it climbs back to the maximum and stops there.
    f.game.scripted.press('visor');
    f.ticks(1);
    expect(visor.isActive).toBe(false);
    expect(f.last('visorToggled')!.payload.reason).toBe('player');
    f.ticks(60 * 25);
    expect(energy()).toBe(100);
  });

  it('drives the visor FX, the AR markers and the arOnly interactables', () => {
    const ctx = f.ctx;
    const fxCalls: Array<[boolean, VisorFxTransition | undefined]> = [];
    const markerCalls: boolean[] = [];
    class FX extends NullVisorFX {
      override setActive(active: boolean, transition?: VisorFxTransition): void {
        fxCalls.push([active, transition]);
        super.setActive(active, transition);
      }
    }
    class Markers extends NullARMarkers {
      override setVisorActive(active: boolean): void {
        markerCalls.push(active);
      }
    }
    ctx.services.provide('visorFx', new FX());
    ctx.services.provide('arMarkers', new Markers());
    const visor = ctx.player.visor;
    visor.grant(false);

    // An enemy registers an arOnly marker with its name, level and health bar.
    const thug = f.spawn('thug', 0, 9, { facing: 0 });
    const marker = ctx.services.arMarkers.list().find((m) => m.spec.kind === 'enemy');
    expect(marker?.spec).toMatchObject({ arOnly: true, level: thug.level, bar: 1, label: ctx.loc.t('enemies.thug.name') });
    // Labels are handed over already localised, so a language switch writes them again.
    const before = ctx.loc.lang;
    ctx.settings.set('lang', before === 'en' ? 'ru' : 'en');
    expect(marker?.spec.label).toBe(ctx.loc.t('enemies.thug.name'));
    expect(marker?.spec.label).toBe(before === 'en' ? 'Аудитор' : 'Auditor');
    ctx.settings.set('lang', before);
    expect(marker?.spec.label).toBe(ctx.loc.t('enemies.thug.name'));

    // An arOnly interactable cannot be focused until the visor is on.
    const coffee = ctx.level!.getInteractable('coffee-lobby')!;
    coffee.arOnly = true;
    const spot = ctx.level!.nav.nearestWalkable(coffee.position.x + 1.1, coffee.position.z, 2)!;
    f.place(spot.x, spot.z, Math.atan2(coffee.position.x - spot.x, coffee.position.z - spot.z));
    f.ticks(2);
    expect(ctx.interaction.focus).toBeNull();

    f.game.scripted.press('visor');
    f.ticks(2);
    expect(visor.isActive).toBe(true);
    expect(ctx.services.visorFx.active).toBe(true);
    expect(fxCalls).toEqual([[true, { instant: false }]]);
    expect(markerCalls).toEqual([true]);
    expect(ctx.interaction.focus).toBe(coffee);

    f.game.scripted.press('visor');
    f.ticks(2);
    expect(fxCalls.map((c) => c[0])).toEqual([true, false]);
    expect(markerCalls).toEqual([true, false]);
    expect(ctx.interaction.focus).toBeNull();
  });

  it('jamming switches it off and keeps it off until every jammer is gone', () => {
    const visor = f.ctx.player.visor;
    visor.grant(false);
    expect(visor.setActive(true)).toBe(true);
    visor.setJammed('tech-1', true);
    visor.setJammed('tech-2', true);
    expect(visor.isJammed).toBe(true);
    expect(visor.isActive).toBe(false);
    expect(f.last('visorToggled')!.payload.reason).toBe('jammed');
    expect(visor.setActive(true)).toBe(false);
    visor.setJammed('tech-1', false);
    expect(visor.canActivate()).toBe(false);
    visor.setJammed('tech-2', false);
    expect(visor.isJammed).toBe(false);
    expect(visor.setActive(true)).toBe(true);
  });

  it('goes off when the hero is knocked out or the run leaves the action', () => {
    const ctx = f.ctx;
    const visor = ctx.player.visor;
    visor.grant(false);
    visor.setActive(true);
    ctx.damage.deal({ target: ctx.player, amount: 999, kind: 'script' });
    expect(visor.isActive).toBe(false);
    expect(f.last('visorToggled')!.payload.reason).toBe('stateChange');
    expect(visor.canActivate()).toBe(false);

    ctx.services.flow.restartFloor();
    visor.setActive(true);
    expect(visor.isActive).toBe(true);
    ctx.services.flow.returnToMenu();
    expect(visor.isActive).toBe(false);
    expect(ctx.player.stats.isVisorActive).toBe(false);
  });
});
