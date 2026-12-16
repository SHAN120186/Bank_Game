import type * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { LocParams } from '../core/Loc';
import type { RegistryEntry } from '../core/Registry';
import type { Vec3 } from '../core/types';
import type { InteractablePlacement } from '../configs/FloorDefinition';
import type { Level } from './Level';

/**
 * Something the hero can use with the interact action (TZ InteractableObject).
 *
 * Subclass it (or use SimpleInteractable) and register a kind in `src/level/interactables/`:
 * the floor data places kinds by id, the InteractionSystem picks the best one in range, shows its
 * prompt, handles the hold timer and calls onInteract().
 */
export abstract class Interactable {
  /** Unique on the floor (from the placement). */
  readonly id: string;
  /** Kind id it was created from. */
  readonly kind: string;
  /** World position of the interaction point (prompt and range are measured from here). */
  readonly position: Vec3;
  /** Loc key of the prompt, e.g. 'interact.coffee' -> "[E] Take a coffee". */
  promptKey = 'interact.generic';
  /** Parameters for the prompt text. */
  promptParams: LocParams | undefined = undefined;
  /** Maximum distance (metres, on the floor plane) from which it can be used. */
  range = 1.8;
  /** Seconds the action must be held; 0 = instant on press. */
  holdTime = 0;
  /** True: only usable (and only shown) while the visor is on. */
  arOnly = false;
  /** Higher wins when several are equally close. */
  priority = 0;
  /** Disabled interactables are ignored. */
  enabled = true;
  /** When true the hero must roughly face it (default) - set false for floor pickups. */
  requireFacing = true;
  /**
   * Optional scene object owned by the interactable. The level adds it to its root and removes it
   * again on unload or removeInteractable(); free its geometry and own materials in dispose().
   */
  object3d: THREE.Object3D | null = null;

  constructor(placement: Pick<InteractablePlacement, 'id' | 'kind' | 'x' | 'z'> & { y?: number }) {
    this.id = placement.id;
    this.kind = placement.kind;
    this.position = { x: placement.x, y: placement.y ?? 1, z: placement.z };
  }

  /** Extra condition checked every step while in range (e.g. "has room for more coffee"). */
  canInteract(_ctx: GameContext): boolean {
    return true;
  }

  /** The hero completed the interaction (after the hold, if any). */
  abstract onInteract(ctx: GameContext): void;

  /** Became / stopped being the focused interactable. */
  onFocus?(ctx: GameContext): void;
  onBlur?(ctx: GameContext): void;
  /** Called every simulation step. */
  update?(ctx: GameContext, dt: number): void;
  /** Called when the level unloads or the interactable is removed from it. */
  dispose?(): void;
}

/** Interactable configured with a callback instead of a subclass. */
export class SimpleInteractable extends Interactable {
  constructor(
    placement: Pick<InteractablePlacement, 'id' | 'kind' | 'x' | 'z'> & { y?: number },
    private readonly handler: (ctx: GameContext, self: SimpleInteractable) => void,
    options: Partial<Pick<Interactable, 'promptKey' | 'promptParams' | 'range' | 'holdTime' | 'arOnly' | 'priority' | 'requireFacing'>> & {
      canInteract?: (ctx: GameContext) => boolean;
    } = {},
  ) {
    super(placement);
    if (options.promptKey !== undefined) this.promptKey = options.promptKey;
    if (options.promptParams !== undefined) this.promptParams = options.promptParams;
    if (options.range !== undefined) this.range = options.range;
    if (options.holdTime !== undefined) this.holdTime = options.holdTime;
    if (options.arOnly !== undefined) this.arOnly = options.arOnly;
    if (options.priority !== undefined) this.priority = options.priority;
    if (options.requireFacing !== undefined) this.requireFacing = options.requireFacing;
    this.condition = options.canInteract ?? null;
  }

  private readonly condition: ((ctx: GameContext) => boolean) | null;

  override canInteract(ctx: GameContext): boolean {
    return this.condition ? this.condition(ctx) : true;
  }

  onInteract(ctx: GameContext): void {
    this.handler(ctx, this);
  }
}

/**
 * An interactable kind: `src/level/interactables/<kind>.ts` default-exports one.
 * `create` receives the placement from the floor data and returns the live interactable.
 */
export interface InteractableKindDefinition extends RegistryEntry {
  /** Kind id used in FloorDefinition.interactables[].kind. */
  readonly id: string;
  create(placement: InteractablePlacement, ctx: GameContext, level: Level): Interactable;
}
