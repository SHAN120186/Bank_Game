import { describe, expect, it } from 'vitest';
import { LAST_DAY } from '../../src/game/calendar';
import { generateDay } from '../../src/game/clients';
import { Ledger, PRESETS } from '../../src/game/ledger';
import { emptyLog, forgetUnsaved, summarize, type ClientLog } from '../../src/game/playlog';
import { OpSession } from '../../src/game/session';
import { Shift } from '../../src/game/shift';
import { newGame } from '../../src/game/state';
import type { Client } from '../../src/game/types';
import { find, fromDrawer, playSession, solve, until } from './helpers';

const start = (c: Client, day: number): OpSession => new OpSession(c, new Ledger(PRESETS.normal.notes), day, () => 600);

describe('checking a document', () => {
  it('a doubt about the wrong row does not hand the money over: the player looks again', () => {
    const c = find(2, (x) => x.data.kind === 'withdraw' && x.data.trap === 'expired');
    const s = start(c, 2);
    until(s, 'check');
    const rev = s.rev;
    s.check(0); // the photo is fine, the date is not
    expect(s.step.t).toBe('check');
    expect(s.rev).toBe(rev); // nothing is redrawn
    expect(s.offended).toBe(false);
    s.check(2);
    expect(s.step.t).toBe('talk');
    solve(s);
    expect(s.refused).toBe(true);
    expect(s.flawless).toBe(true);
  });

  it('a false alarm hurts an honest client and is explained', () => {
    const c = find(1, (x) => x.data.kind === 'withdraw' && x.data.trap === 'none');
    const s = start(c, 1);
    until(s, 'check');
    s.check(0);
    expect(s.step.t).toBe('enter');
    expect(s.offended).toBe(true);
    expect(s.noticed).toBe(false);
    expect(s.why).toHaveLength(1);
    expect(s.why[0]).toContain('это же я');
    expect(s.flawless).toBe(false);
  });

  it('a wrong address sends back to the account, a right one with a doubt does not', () => {
    const c = find(3, (x) => x.op === 'utility');
    const d = c.data;
    if (d.kind !== 'utility') throw new Error('not a bill');
    const s = start(c, 3);
    until(s, 'enter');
    s.enter(d.account.slice(0, 7) + String((Number(d.account[7]) + 1) % 10));
    s.check(0); // the service is the same: look at the address
    expect(s.step.t).toBe('check');
    s.check(1);
    expect(s.step).toMatchObject({ t: 'enter', unit: 'digits' });
    s.enter(d.account);
    s.check(1);
    expect(s.offended).toBe(true);
    expect(s.why[0]).toContain('всё совпадает');
    playSession(s);
    expect(s.hidden).toEqual([]);
  });

  it('a complaint is solved only by the row that really differs', () => {
    const pay = find(3, (x) => x.op === 'utility');
    const d = pay.data;
    if (d.kind !== 'utility') throw new Error('not a bill');
    const s = start({ ...pay, op: 'complaint', data: { kind: 'complaint', refDay: 3, refAccount: d.account, typedAccount: '10000000', amount: d.amount } }, 5);
    until(s, 'check');
    s.check(null);
    s.check(1);
    expect(s.step.t).toBe('check');
    s.check(0);
    expect(s.step.t).toBe('talk');
    playSession(s);
    expect(s.flawless).toBe(true);
  });
});

describe('typing', () => {
  it('what the system refuses stays on the screen to be corrected', () => {
    const w = start(find(1, (x) => x.data.kind === 'withdraw' && x.data.trap === 'none'), 1);
    until(w, 'enter');
    const rev = w.rev;
    for (const v of ['', '0', '650', '999000000']) w.enter(v);
    expect(w.step.t).toBe('enter');
    expect(w.rev).toBe(rev);
    expect(w.feedback.filter((f) => f.kind === 'warn')).toHaveLength(3);
    expect(w.flawless).toBe(true);

    const u = start(find(3, (x) => x.op === 'utility'), 3);
    until(u, 'enter');
    u.enter('1034'); // an account always has eight digits
    expect(u.step.t).toBe('enter');
    u.enter(String(u.solution()?.arg));
    expect(u.step.t).toBe('check');
  });
});

describe('silent mistakes', () => {
  it('nothing said at the window betrays them', () => {
    for (let day = 1; day <= LAST_DAY; day++) {
      for (const c of generateDay(day, 21)) {
        const s = start(c, day);
        for (let i = 0; i < 40 && !s.done; i++) {
          const st = s.step;
          if (st.t === 'enter' && c.data.kind === 'deposit') s.enter(`${String(s.solution()?.arg)}0`);
          else if (st.t === 'check' && c.data.kind === 'withdraw') s.check(null);
          else if (st.t === 'choose') s.choose(1);
          else if (st.t === 'payout') s.payout(fromDrawer(s, st.target + 1000));
          else solve(s);
        }
        expect(s.done).toBe(true);
        if (s.noticed) continue; // this one spoke up
        expect(s.hidden.length).toBeGreaterThan(c.op === 'utility' ? -1 : 0);
        expect(s.feedback.filter((f) => f.kind === 'bad' || f.kind === 'warn')).toEqual([]);
        expect(s.why).toEqual([]);
      }
    }
  });
});

describe('the visor', () => {
  const dayTwo = (seed = 3): Shift => {
    const shift = new Shift(Object.assign(newGame(seed), { day: 2, visorFound: true }), 'normal');
    for (let i = 0; i < 400 && !shift.session; i++) {
      shift.tick(0.5);
      shift.callNext();
    }
    return shift;
  };

  it('charges once per step, however often the button is pressed', () => {
    const shift = dayTwo();
    expect(shift.hintCost()).toBe(15);
    expect(shift.useHint()?.text).toBeTruthy();
    expect(shift.charge).toBe(85);
    expect(shift.hintCost()).toBe(0);
    shift.useHint();
    shift.useHint();
    expect(shift.charge).toBe(85);
    if (shift.session) solve(shift.session);
    expect(shift.hintCost()).toBeGreaterThan(0);
  });

  it('a hint that is too expensive costs nothing', () => {
    const shift = dayTwo();
    shift.charge = 10;
    expect(shift.useHint()).toBeNull();
    expect(shift.charge).toBe(10);
    expect(shift.session?.visorUsed).toBe(false);
  });

  it('suggests notes the drawer really has, with the small ones the client asked for', () => {
    const c = find(4, (x) => x.data.kind === 'withdraw' && x.data.trap === 'none' && x.data.pref === 'small');
    const s = start(c, 4);
    until(s, 'payout');
    expect(s.hint()?.text).toContain('2 × 5\u00a0000');
  });
});

describe('the working day', () => {
  it('lunch never turns the clock back', () => {
    const shift = new Shift(Object.assign(newGame(5), { day: 2 }), 'normal');
    for (let i = 0; i < 4000 && !shift.session; i++) {
      shift.tick(0.5);
      shift.callNext();
    }
    while (shift.clock < 14 * 60 + 47) shift.tick(0.5); // one very long client
    if (shift.session) playSession(shift.session);
    shift.completeSession();
    shift.tick(0.1);
    expect(shift.phase).toBe('lunch');
    const before = shift.clock;
    shift.finishLunch();
    expect(shift.clock).toBe(before);
  });

  it('after the last client the day ends within seconds', () => {
    for (let day = 1; day <= LAST_DAY; day++) {
      const shift = new Shift(Object.assign(newGame(6), { day }), 'normal');
      let idle = 0;
      for (let i = 0; i < 40000 && shift.phase !== 'over' && shift.phase !== 'exam'; i++) {
        if (shift.phase === 'lunch') shift.finishLunch();
        shift.callNext();
        if (shift.session) {
          playSession(shift.session);
          shift.completeSession();
        }
        shift.tick(0.1);
        if (!shift.moreToCome && !shift.waiting.length && !shift.session) idle += 0.1;
      }
      expect(idle).toBeLessThan(20);
    }
  });

  it('a refusal by the rule is paid like the operation', () => {
    const c = find(2, (x) => x.data.kind === 'withdraw' && x.data.trap === 'expired');
    const income = (bad: boolean): number => {
      const shift = new Shift(Object.assign(newGame(1), { day: 2 }), 'normal');
      const s = new OpSession(c, shift.ledger, 2, () => 600);
      shift.entries.push({ client: c, state: 'window', x: 6, y: 0, tx: 6, ty: 0, seated: false, seat: null, patienceLeft: 100, wentRed: false, angry: false });
      shift.session = s;
      while (!s.done) {
        if (bad && s.step.t === 'check') s.check(null);
        else solve(s);
      }
      return shift.completeSession()?.income ?? 0;
    };
    expect(income(false)).toBe(income(true));
  });
});

describe('the report', () => {
  const entry = (day: number, ticket: string, left = false): ClientLog => ({ day, ticket, op: 'deposit', sec: 10, steps: {}, stars: 4, reasons: [], hints: 0, slips: 0, hidden: [], noticed: false, ...(left ? { left: true } : {}) });

  it('a client who left after the last save is not counted twice after a reload', () => {
    const log = emptyLog();
    log.clients.push(entry(2, 'К-007', true), entry(3, 'К-001', true), entry(3, 'К-002'), entry(3, 'К-003', true), entry(3, 'К-004', true));
    forgetUnsaved(log, 3, ['К-001', 'К-003']); // the save knows that К-003 has gone, but not К-004
    expect(log.clients.map((c) => `${c.day}${c.ticket}`)).toEqual(['2К-007', '3К-001', '3К-002', '3К-003']);
    const fresh = emptyLog();
    fresh.clients.push(entry(2, 'К-007', true));
    forgetUnsaved(fresh, 3, []);
    expect(fresh.clients).toHaveLength(1); // yesterday stays as it was
  });

  it('speaks about the player without guessing who they are', () => {
    const log = emptyLog('390×844');
    log.runs = 3;
    log.clients.push({ ...entry(1, 'К-001'), hidden: ['overTyped', 'overPaid', 'wrongRate', 'wrongAccount', 'expiredServed', 'wrongPerson'], offended: true, refused: true, hints: 2 }, { ...entry(5, 'К-090'), exam: true, noticed: true });
    log.days.push({ day: 1, served: 1, left: 0, meanStars: 4, diff: -5000, found: true, reconSec: 40, reconHints: 1 }, { day: 2, served: 1, left: 0, meanStars: 4, diff: 5000, found: false, reconSec: 40, bought: [] });
    const t = summarize(log);
    expect(t).not.toMatch(/начинал|купил|не нашёл|нашёл сам|выдал |записал |ошибся/);
    expect(t).toContain('вечер ещё не закончен');
    expect(t).toContain('без покупок');
    expect(t).toContain('подсказок визора: 1');
    expect(t).toContain('Экзамен: пройдено ситуаций 1, с ошибкой 1');
    expect(t).toContain('записано больше, чем насчитала машинка');
  });
});
