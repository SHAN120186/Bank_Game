import type { EventBus } from './EventBus';
import { StateMachine } from './StateMachine';

/** High-level game states. The first six come from the TZ; MissionSummary and Victory are ours. */
export const GAME_STATES = [
  'MainMenu',
  'BankRoutine',
  'ActionMode',
  'UpgradeHub',
  'Paused',
  'GameOver',
  'MissionSummary',
  'Victory',
] as const;
export type GameState = (typeof GAME_STATES)[number];

/** States in which the fixed-step gameplay simulation advances. */
export const SIMULATED_STATES: readonly GameState[] = ['BankRoutine', 'ActionMode'];

export function isGameState(value: unknown): value is GameState {
  return typeof value === 'string' && (GAME_STATES as readonly string[]).includes(value);
}

/**
 * Owns the current high-level state and publishes `gameStateChanged`.
 * Pausing is only possible from a simulated state and remembers where to return to;
 * while Paused (or in any non-simulated state) the simulation clock does not advance.
 */
export class GameStateManager {
  private readonly fsm: StateMachine<GameState, GameStateManager>;
  private resumeTo: GameState | null = null;
  private lastPayload: unknown = undefined;

  constructor(private readonly events: EventBus) {
    this.fsm = new StateMachine<GameState, GameStateManager>(this);
    for (const id of GAME_STATES) this.fsm.add(id, {});
    this.fsm.onTransition = (from, to) => {
      this.events.emit('gameStateChanged', { from, to, payload: this.lastPayload });
    };
  }

  /** Enters the initial state (normally MainMenu). */
  start(initial: GameState = 'MainMenu', payload?: unknown): void {
    this.lastPayload = payload;
    this.fsm.start(initial);
  }

  get started(): boolean {
    return this.fsm.started;
  }

  /** Current state. Before start() this reads 'MainMenu'. */
  get current(): GameState {
    return this.fsm.currentOrNull ?? 'MainMenu';
  }

  get previous(): GameState | null {
    return this.fsm.previous;
  }

  /** Real seconds spent in the current state (advanced by tick()). */
  get timeInState(): number {
    return this.fsm.timeInState;
  }

  is(state: GameState): boolean {
    return this.current === state;
  }

  isAnyOf(...states: GameState[]): boolean {
    return states.includes(this.current);
  }

  /** True while the gameplay simulation should advance. */
  get isSimulating(): boolean {
    return SIMULATED_STATES.includes(this.current);
  }

  get isPaused(): boolean {
    return this.current === 'Paused';
  }

  /** The state a resume() would return to (only meaningful while Paused). */
  get pausedFrom(): GameState | null {
    return this.resumeTo;
  }

  /**
   * Switches to another state. `payload` is forwarded in the `gameStateChanged` event
   * (e.g. the mission summary data). Returns false when the state is already current.
   * To pause/unpause use pause()/resume() so the return state is tracked.
   */
  set(to: GameState, payload?: unknown): boolean {
    if (!this.fsm.started) {
      this.start(to, payload);
      return true;
    }
    if (this.fsm.current === to) return false;
    if (to !== 'Paused') this.resumeTo = null;
    this.lastPayload = payload;
    return this.fsm.transition(to);
  }

  /** Pauses a simulated state. Returns false when the current state cannot be paused. */
  pause(): boolean {
    if (!this.isSimulating) return false;
    const from = this.current;
    this.lastPayload = undefined;
    this.resumeTo = from;
    return this.fsm.transition('Paused');
  }

  /** Leaves Paused and returns to the state that was paused. */
  resume(): boolean {
    if (!this.isPaused) return false;
    const to = this.resumeTo ?? 'ActionMode';
    this.resumeTo = null;
    this.lastPayload = undefined;
    return this.fsm.transition(to);
  }

  togglePause(): boolean {
    return this.isPaused ? this.resume() : this.pause();
  }

  /** Advances the time-in-state clock; called once per rendered frame with real seconds. */
  tick(realDt: number): void {
    this.fsm.update(realDt);
  }
}
