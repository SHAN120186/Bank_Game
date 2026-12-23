import { expect } from 'vitest';
import { generateDay } from '../../src/game/clients';
import { DENOMS, splitAmount } from '../../src/game/money';
import type { OpSession } from '../../src/game/session';
import type { Shift } from '../../src/game/shift';
import type { Client } from '../../src/game/types';

export function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

/** What a player can really put on the tray: only notes that are in the drawer. */
export function fromDrawer(s: OpSession, amount: number): Record<number, number> {
  const notes = splitAmount(amount, DENOMS, s.ledger.drawer);
  if (!notes) throw new Error(`the drawer cannot pay ${amount}: ${JSON.stringify(s.ledger.drawer)}`);
  return notes as Record<number, number>;
}

/** Play the current step with the right answer. */
export function solve(s: OpSession): void {
  const sol = s.solution();
  if (!sol) return;
  if (sol.action === 'greet') s.greet(sol.arg as 'uz');
  if (sol.action === 'pocket') s.resolvePocket('return');
  if (sol.action === 'accept') s.acceptCount();
  if (sol.action === 'enter') s.enter(sol.arg as string);
  if (sol.action === 'check') s.check(sol.arg as number | null);
  if (sol.action === 'choose') s.choose(sol.arg as number);
  if (sol.action === 'payout') s.payout(fromDrawer(s, sol.arg as number));
  if (sol.action === 'talk') s.talk(sol.arg as number);
}

export function playSession(s: OpSession, limit = 30): void {
  for (let i = 0; i < limit && !s.done; i++) solve(s);
}

/** Bring a session to the given step with right answers. */
export function until(s: OpSession, t: string): void {
  for (let i = 0; i < 30 && !s.done && s.step.t !== t; i++) solve(s);
  expect(s.step.t).toBe(t);
}

export function find(day: number, ok: (c: Client) => boolean): Client {
  for (let seed = 1; seed < 500; seed++) {
    const c = generateDay(day, seed).find(ok);
    if (c) return c;
  }
  throw new Error('no such client');
}

/** Plays the shift to its end. `wrong` may answer a step instead of the right answer: then it returns true. */
export function playDay(shift: Shift, wrong: (s: OpSession) => boolean = () => false): void {
  for (let i = 0; i < 40000 && shift.phase !== 'over'; i++) {
    if (shift.phase === 'lunch') shift.finishLunch();
    if (!shift.session) shift.callNext();
    const s = shift.session;
    if (s) {
      for (let k = 0; k < 60 && !s.done; k++) if (!wrong(s)) solve(s);
      expect(s.done).toBe(true);
      shift.completeSession();
    }
    shift.tick(0.5);
  }
  expect(shift.phase).toBe('over');
}
