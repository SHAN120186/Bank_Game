import type { GameContext } from '../core/GameContext';
import { SystemOrder, type GameSystem } from '../core/Systems';
import type { Interactable } from './Interactable';

/**
 * Picks the best interactable in range of the hero, runs the press / hold logic and calls
 * onInteract. The HUD shows `focus` (prompt text) and `holdProgress`.
 * Publishes interactionFocusChanged, interactionHoldStarted, interactionHoldCancelled, interacted.
 */
export class InteractionSystem implements GameSystem {
  readonly id = 'interaction';
  readonly order = SystemOrder.Interaction;
  /** Set false to suspend interaction (cut-scenes). */
  enabled = true;
  private ctx!: GameContext;
  private _focus: Interactable | null = null;
  private holdTime = 0;
  private holding = false;
  /** After a completed hold the button must be released before the next interaction starts. */
  private needRelease = false;

  init(ctx: GameContext): void {
    this.ctx = ctx;
  }

  /** The interactable the prompt belongs to, or null. */
  get focus(): Interactable | null {
    return this._focus;
  }

  /** 0..1 progress of the hold in progress (0 for instant interactables). */
  get holdProgress(): number {
    const f = this._focus;
    if (!f || f.holdTime <= 0) return 0;
    return Math.min(1, this.holdTime / f.holdTime);
  }

  fixedUpdate(dt: number): void {
    const ctx = this.ctx;
    const level = ctx.level;
    if (!level) {
      this.setFocus(null);
      return;
    }
    const list = level.interactables;
    for (let i = 0; i < list.length; i++) list[i]?.update?.(ctx, dt);

    const player = ctx.player;
    const usable = this.enabled && player.alive && !player.controller.isDashing && !player.combat.isAttacking;
    this.setFocus(usable ? this.pick(list) : null);

    const focus = this._focus;
    const input = ctx.input;
    if (!input.isDown('interact')) this.needRelease = false;
    if (!focus) return;

    if (focus.holdTime <= 0) {
      if (input.consumePress('interact')) this.complete(focus);
      return;
    }
    if (input.isDown('interact') && !this.needRelease) {
      if (!this.holding) {
        this.holding = true;
        this.holdTime = 0;
        input.consume('interact');
        ctx.services.audio.play('interact.start');
        ctx.events.emit('interactionHoldStarted', { interactable: focus });
      }
      this.holdTime += dt;
      if (this.holdTime >= focus.holdTime) {
        this.holding = false;
        this.holdTime = 0;
        this.needRelease = true;
        this.complete(focus);
      }
    } else if (this.holding) {
      this.cancelHold(focus);
    }
  }

  onFloorUnloading(): void {
    this.setFocus(null);
  }

  snapshot(): unknown {
    const f = this._focus;
    return {
      focusId: f?.id ?? null,
      kind: f?.kind ?? null,
      promptKey: f?.promptKey ?? null,
      holdProgress: this.holdProgress,
    };
  }

  private complete(target: Interactable): void {
    const ctx = this.ctx;
    // Turn towards what is being used, then act.
    ctx.player.controller.faceTowards(Math.atan2(target.position.x - ctx.player.position.x, target.position.z - ctx.player.position.z));
    ctx.player.playAction('interact');
    ctx.services.audio.play('interact.done');
    try {
      target.onInteract(ctx);
    } catch (error) {
      console.error(`[Interaction] "${target.id}".onInteract threw`, error);
    }
    ctx.events.emit('interacted', { interactable: target, kind: target.kind, id: target.id });
  }

  private cancelHold(target: Interactable): void {
    this.holding = false;
    this.holdTime = 0;
    this.ctx.events.emit('interactionHoldCancelled', { interactable: target });
  }

  private setFocus(next: Interactable | null): void {
    if (next === this._focus) return;
    const prev = this._focus;
    if (prev) {
      if (this.holding) this.cancelHold(prev);
      prev.onBlur?.(this.ctx);
    }
    this._focus = next;
    this.holdTime = 0;
    this.holding = false;
    next?.onFocus?.(this.ctx);
    this.ctx.events.emit('interactionFocusChanged', { interactable: next });
  }

  private pick(list: readonly Interactable[]): Interactable | null {
    const ctx = this.ctx;
    const p = ctx.player.position;
    const facing = ctx.player.facing;
    const fx = Math.sin(facing);
    const fz = Math.cos(facing);
    const visorOn = ctx.player.stats.isVisorActive;
    let best: Interactable | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < list.length; i++) {
      const it = list[i] as Interactable;
      if (!it.enabled || (it.arOnly && !visorOn)) continue;
      const dx = it.position.x - p.x;
      const dz = it.position.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist > it.range) continue;
      const dot = dist > 1e-4 ? (dx * fx + dz * fz) / dist : 1;
      // Things behind the hero only count when they are really close.
      if (it.requireFacing && dot < -0.25 && dist > 0.9) continue;
      if (!it.canInteract(ctx)) continue;
      let score = dist - dot * 0.45 - it.priority * 0.5;
      if (it === this._focus) score -= 0.3; // hysteresis: keep the current focus when it is a close call
      if (score < bestScore) {
        bestScore = score;
        best = it;
      }
    }
    return best;
  }
}
