import { describe, expect, it } from 'vitest';
import { LAST_DAY } from '../../src/game/calendar';
import { generateDay } from '../../src/game/clients';
import { Ledger, PRESETS } from '../../src/game/ledger';
import { emptyLog, forgetUnsaved, summarize, type ClientLog } from '../../src/game/playlog';
import { OpSession } from '../../src/game/session';
import { Shift } from '../../src/game/shift';
import { newGame } from '../../src/game/state';
import type { Client } from '../../src/game/types';
import { find, fromDrawer, playDay, playSession, solve, until } from './helpers';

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
    // two different dates side by side: the answer says how to read them
    const again = start(c, 1);
    until(again, 'check');
    again.check(2);
    const until8 = c.data.kind === 'withdraw' ? c.data.doc.expires : '';
    expect(again.why[0]).toContain(`действует до ${until8}`);
  });

  it('a right doubt says what is wrong with the document', () => {
    for (const [trap, row, word] of [['face', 0, 'разные люди'], ['name', 1, 'имена'], ['expired', 2, 'срок']] as const) {
      const day = trap === 'expired' ? 2 : trap === 'face' ? 3 : 4;
      const s = start(find(day, (x) => x.data.kind === 'withdraw' && x.data.trap === trap), day);
      until(s, 'check');
      s.check(row);
      expect(s.feedback.at(-1)).toMatchObject({ kind: 'ok' });
      expect(s.feedback.at(-1)?.text).toContain(word);
    }
  });

  it('money given on an expired document is named the next morning: who, until when, when', () => {
    const shift = new Shift(newGame(3), 'normal');
    shift.st.day = 2;
    const day2 = new Shift(shift.st, 'normal');
    playDay(day2, (s) => {
      if (s.step.t !== 'check' || !s.step.rows[2]?.mismatch) return false;
      s.check(null);
      return true;
    });
    const told = day2.outcomes.map((o) => o.text).find((t) => t.includes('Проверка заметила'));
    expect(told).toMatch(/К-00\d — документ действовал до \d\d\.\d\d\.\d{4}, а деньги выдали 24\.02\.2026/);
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
  it('a client who counted wrong at home takes the right sum back with a word, and a wrong record stays silent', () => {
    const c = find(1, (x) => x.data.kind === 'deposit' && !!x.data.claimed);
    const right = start(c, 1);
    playSession(right);
    expect(right.feedback.at(-1)).toMatchObject({ kind: 'ok' });
    expect(right.feedback.at(-1)?.text).toContain('сосчитали неверно');
    const wrong = start(c, 1);
    until(wrong, 'enter');
    wrong.enter(String(c.data.kind === 'deposit' ? c.data.claimed : 0));
    expect(wrong.done).toBe(true);
    expect(wrong.hidden).toEqual(['overTyped']);
    expect(wrong.feedback.some((f) => /неверно|ошиб/i.test(f.text))).toBe(false);
  });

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

  it('a wrong rate can be taken back until the money is handed over, and the glasses do not help to pay it', () => {
    for (const at of ['enter', 'payout'] as const) {
      const c = find(2, (x) => x.data.kind === 'exchange' && !x.strict);
      const s = start(c, 2);
      until(s, 'choose');
      expect(s.rateChosen).toBe(false);
      s.choose(1); // a slip of the finger
      until(s, at);
      const tip = s.hint();
      expect(tip?.text).toContain('Курс не тот');
      expect(tip?.ghost).toBeUndefined();
      s.rechooseRate();
      expect(s.step.t).toBe('choose');
      s.choose(0);
      until(s, at);
      expect(s.hint()?.text).not.toContain('Курс не тот');
      playSession(s);
      expect(s.flawless).toBe(true);
      expect(s.ledger.diff()).toBe(0);
    }
  });

  it('a mistyped withdrawal is not paid out with the help of the glasses either', () => {
    const c = find(2, (x) => x.data.kind === 'withdraw' && x.data.trap === 'none' && x.data.balance >= x.data.amount + 1000000);
    const s = start(c, 2);
    until(s, 'enter');
    const right = String(s.solution()?.arg);
    s.enter(String(Number(right) + 1000000));
    expect(s.step.t).toBe('payout');
    expect(s.hint()?.text).toContain('← Сумма');
    s.retypeSum();
    s.enter(right);
    expect(s.hint()?.text).toContain('Положи так');
  });

  it('the glasses do not call a stack fine when the client has named more than it holds', () => {
    const c = find(4, (x) => x.data.kind === 'deposit' && !!x.data.claimed && x.data.mixedNote === null);
    const s = start(c, 4);
    until(s, 'countIn');
    expect(s.hint()?.text).toContain('Верь машинке');
    const honest = start(find(4, (x) => x.data.kind === 'deposit' && !x.data.claimed && x.data.mixedNote === null), 4);
    until(honest, 'countIn');
    expect(honest.hint()?.text).toContain('всё в порядке');
  });

  it('lunch charges what it promises and never above the top', () => {
    const shift = dayTwo();
    for (const [before, gain] of [[100, 0], [85, 15], [40, 30]] as const) {
      shift.phase = 'lunch';
      shift.charge = before;
      expect(shift.lunchCharge).toBe(gain);
      shift.finishLunch();
      expect(shift.charge).toBe(before + gain);
    }
  });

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
  it('the button names the one who really comes: who came first, sitting or standing', () => {
    const shift = new Shift(newGame(7), 'normal');
    let called = 0;
    for (let i = 0; i < 4000 && called < 7; i++) {
      shift.tick(0.5);
      if (shift.session) {
        playSession(shift.session);
        shift.completeSession();
      }
      if (shift.waiting.length < 2 && shift.moreToCome) continue; // let a queue gather
      const next = shift.next;
      if (!next) continue;
      expect(shift.waiting.every((e) => e.client.arriveAt >= next.client.arriveAt)).toBe(true);
      expect(shift.callNext()).toBe(true);
      expect(shift.current?.client.ticket).toBe(next.client.ticket);
      called++;
    }
    expect(called).toBe(7);
  });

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

  it('counts a client who has left as one star, like the results of the day', () => {
    const log = emptyLog();
    log.clients.push({ ...entry(4, 'К-001'), stars: 5 }, { ...entry(4, 'К-002', true), stars: 1 });
    expect(summarize(log)).toContain('средняя оценка 3,0★');
  });

  it('tells how much of a difference was left when a part of it was found', () => {
    const log = emptyLog();
    const day = { served: 7, left: 0, meanStars: 4, reconSec: 40 };
    log.days.push({ ...day, day: 1, diff: -36080000, rest: -50000, found: false }, { ...day, day: 2, diff: -50000, rest: -50000, found: false }, { ...day, day: 3, diff: -30000, rest: 0, found: true }, { ...day, day: 4, diff: -70000, found: false });
    const said = summarize(log).split('\n').filter((l) => /^ {2}День/.test(l));
    expect(said[0]).toContain('недостача 36\u00a0080\u00a0000 сум, найдено не всё: осталось 50\u00a0000 сум');
    expect(said[1]).toContain('недостача 50\u00a0000 сум, причина не найдена');
    expect(said[2]).toContain('причина найдена');
    expect(said[3]).toContain('причина не найдена'); // a report begun before this number was kept
  });

  it('tells that a player has stopped in the middle of the recount', () => {
    const log = emptyLog();
    log.recon = { day: 1, sec: 83.4, hints: 2 };
    expect(summarize(log).split('\n').at(-1)).toBe('  День 1 — сверка не закончена, прошло 1 мин 23 с, подсказок визора: 2');
    log.recon.hints = 0;
    expect(summarize(log).split('\n').at(-1)).toBe('  День 1 — сверка не закончена, прошло 1 мин 23 с');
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
