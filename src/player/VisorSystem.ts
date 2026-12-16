import type { IVisorSystem, VisorToggleReason } from '../core/contracts';
import type { GameContext } from '../core/GameContext';
import type { Disposer } from '../core/types';

/** Lens brightness of the visor on the hero's head: worn but off / switched on. */
const LENS_OFF = 0.12;
const LENS_ON = 1.5;

/**
 * The AR visor (TZ VisorSystem).
 *
 * Rules, all numbers from PlayerConfig / GameBalanceConfig through PlayerStats:
 *   - the hero must own the visor (`hasVisor`); it is granted by the routine intro, or by the
 *     flow director's debug flag at the start of a run;
 *   - it switches on only with visorEnergy >= visorMinEnergyToActivate (10) and when not jammed;
 *   - while on it drains visorDrainRate (8.5) per second and switches itself off at 0;
 *   - while off it regenerates visorRegenRate (5) per second;
 *   - while on, hero damage gets +visorDamageBonus (25 %): PlayerCombat reads
 *     stats.isVisorActive, which only this class writes.
 *
 * It publishes `visorToggled` and drives everything that follows the AR mode: the post effect
 * (IVisorFX), the arOnly AR markers (enemy bars, weak points, hidden interactables' markers),
 * the audio filter and the lens glow. arOnly interactables follow stats.isVisorActive themselves.
 */
export class VisorSystem implements IVisorSystem {
  private owned = false;
  private active = false;
  private readonly jammers = new Set<string>();
  private readonly disposers: Disposer[] = [];

  constructor(private readonly ctx: GameContext) {
    this.owned = ctx.save.data.profile.hasVisor === true;
    this.disposers.push(
      ctx.events.on('runStarted', () => this.setActive(false, 'stateChange')),
      ctx.events.on('floorUnloading', () => this.setActive(false, 'stateChange')),
      ctx.events.on('playerDefeated', () => this.setActive(false, 'stateChange')),
      ctx.events.on('gameStateChanged', ({ to }) => {
        if (to !== 'ActionMode' && to !== 'BankRoutine' && to !== 'Paused') this.setActive(false, 'stateChange');
      }),
    );
    this.applyWorn();
  }

  get hasVisor(): boolean {
    return this.owned;
  }
  get isActive(): boolean {
    return this.active;
  }
  get isJammed(): boolean {
    return this.jammers.size > 0;
  }

  grant(persist = true): void {
    if (persist) {
      const profile = this.ctx.save.data.profile;
      if (!profile.hasVisor) {
        profile.hasVisor = true;
        this.ctx.save.commit();
      }
    }
    if (this.owned) return;
    this.owned = true;
    this.applyWorn();
  }

  revoke(): void {
    this.setActive(false, 'script');
    this.owned = false;
    this.applyWorn();
  }

  canActivate(): boolean {
    const ctx = this.ctx;
    return (
      this.owned &&
      !this.isJammed &&
      ctx.player.alive &&
      ctx.player.stats.visorEnergy + 1e-9 >= ctx.config.balance.visorMinEnergyToActivate
    );
  }

  toggle(reason: VisorToggleReason = 'player'): boolean {
    return this.setActive(!this.active, reason);
  }

  setActive(active: boolean, reason: VisorToggleReason = 'script'): boolean {
    if (active === this.active) return this.active;
    const ctx = this.ctx;
    const services = ctx.services;
    if (active && !this.canActivate()) {
      if (reason === 'player') services.audio.play('visor.denied');
      return false;
    }
    this.active = active;
    ctx.player.stats.isVisorActive = active;
    services.visorFx.setActive(active, { instant: reason === 'stateChange' });
    services.arMarkers.setVisorActive(active);
    services.audio.setVisorFilter(active);
    if (reason !== 'stateChange') services.audio.play(active ? 'visor.on' : 'visor.off');
    this.applyWorn();
    ctx.events.emit('visorToggled', { active, reason, energy: ctx.player.stats.visorEnergy });
    return this.active;
  }

  setJammed(sourceId: string, jammed: boolean): void {
    const was = this.isJammed;
    if (jammed) this.jammers.add(sourceId);
    else this.jammers.delete(sourceId);
    const now = this.isJammed;
    if (was === now) return;
    this.ctx.services.visorFx.setJam(now ? 1 : 0);
    if (now) this.setActive(false, 'jammed');
    // Published for every change, also when the visor was off and when the jam ends.
    this.ctx.events.emit('visorJamChanged', { jammed: now });
  }

  update(dt: number): void {
    const ctx = this.ctx;
    const stats = ctx.player.stats;
    if (this.owned && ctx.input.consumePress('visor')) this.toggle('player');
    if (this.active) {
      stats.drainVisorEnergy(stats.get('visorDrainRate') * dt);
      if (stats.visorEnergy <= 1e-9) this.setActive(false, 'energyEmpty');
    } else if (stats.visorEnergy < stats.maxVisorEnergy) {
      stats.restoreVisorEnergy(stats.get('visorRegenRate') * dt);
    }
  }

  snapshot(): Record<string, unknown> {
    return { hasVisor: this.owned, active: this.active, jammed: this.isJammed, jammers: [...this.jammers] };
  }

  dispose(): void {
    this.setActive(false, 'stateChange');
    for (const d of this.disposers) d();
    this.disposers.length = 0;
  }

  private applyWorn(): void {
    this.ctx.player.setVisorWorn(this.owned, this.active ? LENS_ON : LENS_OFF);
  }
}
