import type { Disposer } from './types';

/**
 * The event map. Every module adds its own events by declaration merging:
 *
 *   declare module '../core/EventBus' {
 *     interface GameEvents {
 *       lootCollected: { lootId: string; amount: number };
 *     }
 *   }
 *
 * The key is the event name, the value is the payload type (use `void` for no payload).
 * Core events are declared next to the code that publishes them (see src/core/events.ts).
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface GameEvents {}

export type GameEventName = keyof GameEvents;
export type GameEventHandler<K extends GameEventName> = (payload: GameEvents[K]) => void;

/** Emit signature: events whose payload is `void` are emitted without a second argument. */
type EmitArgs<K extends GameEventName> = GameEvents[K] extends void ? [] : [payload: GameEvents[K]];

interface Listener {
  handler: (payload: never) => void;
  once: boolean;
  dead: boolean;
}

export type EventErrorReporter = (eventName: string, error: unknown) => void;

/**
 * Typed publish/subscribe. Synchronous delivery in subscription order.
 * A handler that throws is reported and does not stop the remaining handlers.
 * Subscribing/unsubscribing while an event is being delivered is safe.
 */
export class EventBus {
  private readonly listeners = new Map<string, Listener[]>();
  private readonly anyListeners: Array<(name: GameEventName, payload: unknown) => void> = [];
  private depth = 0;
  private needsSweep = false;
  /** Replace to route handler errors elsewhere (default: console.error). */
  onError: EventErrorReporter = (eventName, error) => {
    console.error(`[EventBus] handler for "${eventName}" threw`, error);
  };

  on<K extends GameEventName>(name: K, handler: GameEventHandler<K>): Disposer {
    return this.add(name, handler, false);
  }

  once<K extends GameEventName>(name: K, handler: GameEventHandler<K>): Disposer {
    return this.add(name, handler, true);
  }

  off<K extends GameEventName>(name: K, handler: GameEventHandler<K>): void {
    const list = this.listeners.get(name);
    if (!list) return;
    for (const l of list) {
      if (l.handler === (handler as Listener['handler'])) l.dead = true;
    }
    this.sweepSoon();
  }

  /** Observes every event (debug tools, telemetry, tests). */
  onAny(handler: (name: GameEventName, payload: unknown) => void): Disposer {
    this.anyListeners.push(handler);
    return () => {
      const i = this.anyListeners.indexOf(handler);
      if (i >= 0) this.anyListeners.splice(i, 1);
    };
  }

  emit<K extends GameEventName>(name: K, ...args: EmitArgs<K>): void {
    const payload = args[0] as GameEvents[K];
    const list = this.listeners.get(name);
    this.depth++;
    try {
      if (list) {
        // Listeners added during delivery are not called for this emit.
        const count = list.length;
        for (let i = 0; i < count; i++) {
          const l = list[i];
          if (!l || l.dead) continue;
          if (l.once) {
            l.dead = true;
            this.needsSweep = true;
          }
          try {
            (l.handler as (p: GameEvents[K]) => void)(payload);
          } catch (error) {
            this.report(name, error);
          }
        }
      }
      if (this.anyListeners.length > 0) {
        for (const h of this.anyListeners.slice()) {
          try {
            h(name, payload);
          } catch (error) {
            this.report(name, error);
          }
        }
      }
    } finally {
      this.depth--;
      if (this.depth === 0 && this.needsSweep) this.sweep();
    }
  }

  listenerCount(name: GameEventName): number {
    const list = this.listeners.get(name);
    if (!list) return 0;
    let n = 0;
    for (const l of list) if (!l.dead) n++;
    return n;
  }

  /** Removes every subscription. */
  clear(): void {
    this.listeners.clear();
    this.anyListeners.length = 0;
  }

  private add<K extends GameEventName>(name: K, handler: GameEventHandler<K>, once: boolean): Disposer {
    const listener: Listener = { handler: handler as Listener['handler'], once, dead: false };
    let list = this.listeners.get(name);
    if (!list) {
      list = [];
      this.listeners.set(name, list);
    }
    list.push(listener);
    return () => {
      if (listener.dead) return;
      listener.dead = true;
      this.sweepSoon();
    };
  }

  private report(name: string, error: unknown): void {
    try {
      this.onError(name, error);
    } catch {
      /* the reporter itself must never break delivery */
    }
  }

  private sweepSoon(): void {
    if (this.depth === 0) this.sweep();
    else this.needsSweep = true;
  }

  private sweep(): void {
    this.needsSweep = false;
    for (const [name, list] of this.listeners) {
      let w = 0;
      for (let r = 0; r < list.length; r++) {
        const l = list[r];
        if (l && !l.dead) list[w++] = l;
      }
      list.length = w;
      if (w === 0) this.listeners.delete(name);
    }
  }
}
