import type { GameContext } from '../../core/GameContext';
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
 */
export class ExitLift extends Interactable {
  private locked = false;
  private readonly exit: ExitDef | undefined;
  private readonly off: Disposer[] = [];

  constructor(
    placement: InteractablePlacement,
    ctx: GameContext,
    private readonly level: Level,
  ) {
    super({ ...placement, y: placement.y ?? 1.2 });
    const params = (placement.params ?? {}) as ExitLiftParams;
    this.exit = level.getExit(params.exitId ?? placement.id);
    this.range = 2.2;
    this.holdTime = 0.5;
    this.priority = 1;
    const needsClear = this.exit?.requiresClear !== false && level.waves.length > 0 && ctx.services.waves.waveCount > 0;
    this.setLocked(needsClear);
    this.off.push(
      ctx.events.on('waveStarted', () => {
        if (this.exit?.requiresClear !== false) this.setLocked(true);
      }),
      ctx.events.on('allWavesCleared', () => this.setLocked(false)),
    );
  }

  get isLocked(): boolean {
    return this.locked;
  }

  /** Locks/unlocks the exit by hand (scripts, debug). */
  setLocked(locked: boolean): void {
    this.locked = locked;
    this.promptKey = locked ? 'interact.liftLocked' : 'interact.lift';
    this.holdTime = locked ? 0 : 0.5;
    const door = this.exit?.doorId ? this.level.getDoor(this.exit.doorId) : undefined;
    if (door) {
      door.locked = locked;
      if (locked) door.close();
    }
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
  }
}

const exitLift: InteractableKindDefinition = {
  id: 'exit-lift',
  create: (placement, ctx, level) => new ExitLift(placement, ctx, level),
};

export default exitLift;
