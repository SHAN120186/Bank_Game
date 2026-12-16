import type { GameContext } from '../../core/GameContext';
import type { ARMarkerHandle } from '../../core/services';
import type { Disposer } from '../../core/types';
import type { ExitDef, InteractablePlacement } from '../../configs/FloorDefinition';
import { Interactable, type InteractableKindDefinition } from '../Interactable';
import type { Level } from '../Level';

export interface ExitLiftParams {
  /** Id of the FloorDefinition.exits entry this lift belongs to. Default: the placement id. */
  exitId?: string;
}

/**
 * The way to the next floor. While the floor still has waves to clear (and the exit has
 * `requiresClear`), the prompt says it is locked and using it does nothing. Once unlocked, using
 * it opens the doors and publishes `exitRequested`; the flow director does the transition.
 *
 * Lock rule, re-evaluated every simulation step: locked while the exit requires a clear floor,
 * the floor has waves, the wave manager knows about them (`waveCount > 0`) and `allWavesCleared`
 * has not been published since the last `waveStarted`. With no wave manager installed the lift
 * is open. `setLocked(true | false)` overrides the rule, `setLocked(null)` returns to it.
 *
 * When the lock goes away after a fight the doors slide open (the lit cabin shows the way) and an
 * always-visible 'exit' marker points at the lift, visor or not.
 */
export class ExitLift extends Interactable {
  private locked = false;
  private cleared = false;
  private manual: boolean | null = null;
  private readonly exit: ExitDef | undefined;
  private readonly off: Disposer[] = [];
  private marker: ARMarkerHandle | null = null;
  private readonly ctx: GameContext;

  constructor(
    placement: InteractablePlacement,
    ctx: GameContext,
    private readonly level: Level,
  ) {
    super({ ...placement, y: placement.y ?? 1.2 });
    const params = (placement.params ?? {}) as ExitLiftParams;
    this.ctx = ctx;
    this.exit = level.getExit(params.exitId ?? placement.id);
    this.range = ctx.config.balance.exitLiftRange;
    this.priority = 1;
    this.apply(this.wantsLock(ctx));
    this.off.push(
      ctx.events.on('waveStarted', () => {
        this.cleared = false;
      }),
      ctx.events.on('allWavesCleared', () => {
        this.cleared = true;
      }),
      ctx.events.on('languageChanged', () => this.marker?.update({ label: ctx.loc.t('flow.exit') })),
    );
  }

  get isLocked(): boolean {
    return this.locked;
  }

  /** Forces the lock state (scripts, debug); null hands control back to the wave rule. */
  setLocked(locked: boolean | null): void {
    this.manual = locked;
    if (locked !== null) this.apply(locked);
  }

  override update(ctx: GameContext): void {
    const want = this.manual ?? this.wantsLock(ctx);
    if (want !== this.locked) this.apply(want);
  }

  onInteract(ctx: GameContext): void {
    if (this.locked) {
      ctx.services.audio.play('ui.denied');
      return;
    }
    if (this.exit?.doorId) this.level.getDoor(this.exit.doorId)?.open();
    ctx.services.audio.play('lift.ding');
    ctx.events.emit('exitRequested', { exitId: this.exit?.id ?? this.id, toFloor: this.exit?.toFloor ?? null });
  }

  override dispose(): void {
    for (const off of this.off) off();
    this.off.length = 0;
    this.marker?.remove();
    this.marker = null;
  }

  private wantsLock(ctx: GameContext): boolean {
    if (this.exit?.requiresClear === false || this.cleared) return false;
    return this.level.waves.length > 0 && ctx.services.waves.waveCount > 0;
  }

  private apply(locked: boolean): void {
    this.locked = locked;
    this.promptKey = locked ? 'interact.liftLocked' : 'interact.lift';
    this.holdTime = locked ? 0 : this.ctx.config.balance.exitLiftHold;
    const door = this.exit?.doorId ? this.level.getDoor(this.exit.doorId) : undefined;
    if (door) {
      door.locked = locked;
      if (locked) door.close();
      // The way out after a fight is an open lift, not a closed door with a prompt.
      else if (this.cleared) door.open();
    }
    if (locked || !this.cleared) {
      this.marker?.remove();
      this.marker = null;
    } else if (!this.marker) {
      const ctx = this.ctx;
      this.marker = ctx.services.arMarkers.add({
        kind: 'exit',
        anchor: { x: this.position.x, y: 0, z: this.position.z },
        offsetY: 2.5,
        arOnly: false,
        label: ctx.loc.t('flow.exit'),
        state: 'open',
        maxDistance: 80,
      });
    }
  }
}

const exitLift: InteractableKindDefinition = {
  id: 'exit-lift',
  // The foundation's plain version: a file with the same id and the default priority replaces it.
  priority: -100,
  create: (placement, ctx, level) => new ExitLift(placement, ctx, level),
};

export default exitLift;
