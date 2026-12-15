import type { GameContext } from '../core/GameContext';
import type { RegistryEntry } from '../core/Registry';
import type { Disposer } from '../core/types';

/**
 * Quick-slot gadget (TZ: 4 slots - coffee boost, shield, taser, special ability).
 * One file per gadget in `src/player/gadgets/`, default-exporting a GadgetDefinition.
 * GadgetSystem owns the input, cooldown and charge bookkeeping; the definition supplies behaviour.
 */
export type QuickSlot = 1 | 2 | 3 | 4;

/** Mutable per-gadget state kept by GadgetSystem and shown by the quick-slot HUD. */
export interface GadgetState {
  readonly gadgetId: string;
  readonly slot: QuickSlot;
  /** Seconds until it can be used again. */
  cooldownLeft: number;
  /** Seconds the effect is still running (0 when idle). */
  activeLeft: number;
  /** 0..1 charge meter for gadgets that fill up (energy pulse); 1 for the others. */
  meter: number;
  /** Scratch space for the gadget's own data. */
  data: Record<string, unknown>;
}

export type GadgetFailReason = 'cooldown' | 'noCharges' | 'notReady' | 'refused' | 'empty';

export interface GadgetDefinition extends RegistryEntry {
  readonly id: string;
  /** Which quick slot (key 1-4) it occupies. */
  slot: QuickSlot;
  /** Loc keys. */
  nameKey: string;
  descKey: string;
  /** Short icon id for the HUD (free-form, the HUD maps it to a glyph). */
  icon: string;
  /** Seconds between uses. */
  cooldown: number;
  /** Seconds the effect lasts (for the HUD timer); 0 for instant gadgets. */
  duration?: number;
  /**
   * Inventory item that counts the charges (e.g. 'coffee'); each use removes one.
   * Omit for gadgets with unlimited uses.
   */
  chargeItem?: string;
  /** Carry limit of the charge item and the amount the hero starts a run with. */
  maxCharges?: number;
  initialCharges?: number;
  /** Requires the meter to be full (energy pulse). */
  requiresFullMeter?: boolean;
  /** Called once when the gadget system starts; subscribe to events here. */
  init?(ctx: GameContext, state: GadgetState): void | Disposer;
  /** Extra condition beyond cooldown/charges/meter. */
  canUse?(ctx: GameContext, state: GadgetState): boolean;
  /** Performs the gadget. Return false to refuse (nothing is spent). */
  use(ctx: GameContext, state: GadgetState): boolean | void;
  /** Called every simulation step. */
  update?(ctx: GameContext, state: GadgetState, dt: number): void;
}
