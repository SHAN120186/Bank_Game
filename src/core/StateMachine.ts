/**
 * Small generic finite state machine, used by the game state manager and by enemy AI.
 *
 *   const fsm = new StateMachine<'idle' | 'run', Owner>(owner);
 *   fsm.add('idle', { enter(o) {}, update(o, dt) {}, exit(o) {} });
 *   fsm.add('run', { ... });
 *   fsm.start('idle');
 *   fsm.update(dt);
 *   fsm.transition('run');
 */
export interface State<TId extends string, TOwner> {
  /** Called when the state becomes current. `from` is null for the initial state. */
  enter?(owner: TOwner, from: TId | null, fsm: StateMachine<TId, TOwner>): void;
  /** Called every simulation step while current. May call fsm.transition(). */
  update?(owner: TOwner, dt: number, fsm: StateMachine<TId, TOwner>): void;
  /** Called when the state stops being current. */
  exit?(owner: TOwner, to: TId, fsm: StateMachine<TId, TOwner>): void;
  /** Per-state guard: return false to refuse entering this state from `from`. */
  canEnter?(owner: TOwner, from: TId | null): boolean;
  /** Per-state guard: return false to refuse leaving this state for `to`. */
  canExit?(owner: TOwner, to: TId): boolean;
}

/** Global guard: return false to veto the transition. */
export type TransitionGuard<TId extends string, TOwner> = (from: TId | null, to: TId, owner: TOwner) => boolean;
export type TransitionListener<TId extends string, TOwner> = (from: TId | null, to: TId, owner: TOwner) => void;

export class StateMachine<TId extends string, TOwner = undefined> {
  private readonly states = new Map<TId, State<TId, TOwner>>();
  private currentId: TId | null = null;
  private previousId: TId | null = null;
  private elapsed = 0;
  private transitioning = false;
  private queued: TId | null = null;
  /** Optional global guard checked before the per-state guards. */
  guard: TransitionGuard<TId, TOwner> | null = null;
  /** Optional observer called after every successful transition. */
  onTransition: TransitionListener<TId, TOwner> | null = null;

  constructor(readonly owner: TOwner) {}

  add(id: TId, state: State<TId, TOwner>): this {
    this.states.set(id, state);
    return this;
  }

  has(id: TId): boolean {
    return this.states.has(id);
  }

  /** Id of the current state. Throws before start(). */
  get current(): TId {
    if (this.currentId === null) throw new Error('StateMachine: not started');
    return this.currentId;
  }

  /** Id of the current state, or null before start(). */
  get currentOrNull(): TId | null {
    return this.currentId;
  }

  get previous(): TId | null {
    return this.previousId;
  }

  /** Seconds spent in the current state (sum of update dt). */
  get timeInState(): number {
    return this.elapsed;
  }

  get started(): boolean {
    return this.currentId !== null;
  }

  is(id: TId): boolean {
    return this.currentId === id;
  }

  /** Enters the initial state without guards. */
  start(id: TId): void {
    const state = this.require(id);
    this.previousId = null;
    this.currentId = id;
    this.elapsed = 0;
    state.enter?.(this.owner, null, this);
    this.onTransition?.(null, id, this.owner);
  }

  /** True when a transition to `to` would currently be accepted. */
  canTransition(to: TId): boolean {
    if (!this.states.has(to)) return false;
    const from = this.currentId;
    if (this.guard && !this.guard(from, to, this.owner)) return false;
    if (from !== null) {
      const cur = this.states.get(from);
      if (cur?.canExit && !cur.canExit(this.owner, to)) return false;
    }
    const next = this.states.get(to);
    if (next?.canEnter && !next.canEnter(this.owner, from)) return false;
    return true;
  }

  /**
   * Switches state. Returns false when a guard refuses. Re-entering the current state is allowed
   * and runs exit/enter again. A transition requested from inside enter/exit is queued and
   * performed right after the running one.
   */
  transition(to: TId): boolean {
    if (this.currentId === null) {
      this.start(to);
      return true;
    }
    if (this.transitioning) {
      this.queued = to;
      return true;
    }
    if (!this.canTransition(to)) return false;
    const from = this.currentId;
    const next = this.require(to);
    this.transitioning = true;
    try {
      this.states.get(from)?.exit?.(this.owner, to, this);
      this.previousId = from;
      this.currentId = to;
      this.elapsed = 0;
      next.enter?.(this.owner, from, this);
    } finally {
      this.transitioning = false;
    }
    this.onTransition?.(from, to, this.owner);
    if (this.queued !== null) {
      const q = this.queued;
      this.queued = null;
      this.transition(q);
    }
    return true;
  }

  update(dt: number): void {
    if (this.currentId === null) return;
    this.elapsed += dt;
    this.states.get(this.currentId)?.update?.(this.owner, dt, this);
  }

  private require(id: TId): State<TId, TOwner> {
    const s = this.states.get(id);
    if (!s) throw new Error(`StateMachine: unknown state "${id}"`);
    return s;
  }
}
