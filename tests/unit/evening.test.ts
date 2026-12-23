import { describe, expect, it } from 'vitest';
import { LAST_DAY, USD_BUY, USD_SELL } from '../../src/game/calendar';
import { closeDay, dayMoney, lateNews, morningOutcomes, nextDay } from '../../src/game/day';
import { causeOf, CLEAN, Evening } from '../../src/game/evening';
import { fingerprints, Ledger, PRESETS } from '../../src/game/ledger';
import { DENOMS, fmt, notesTotal, splitAmount } from '../../src/game/money';
import { Rng } from '../../src/game/rng';
import { OpSession } from '../../src/game/session';
import { Shift } from '../../src/game/shift';
import { newGame, type GameState } from '../../src/game/state';
import type { JournalLine } from '../../src/game/types';
import { find, fromDrawer, playDay, solve, until } from './helpers';

const line = (id: number, kind: JournalLine['kind'], amount: number, actual: number, more: Partial<JournalLine> = {}): JournalLine => ({ id, time: 600, ticket: `К-00${id}`, name: '', kind, label: '', amount, actual, replay: '', ...more });
const usd = (id: number, n: number, rate: number, actual?: number): JournalLine => line(id, 'exchange', -n * USD_BUY, actual ?? -n * rate, { usd: n, rateUsed: rate, rateRight: USD_BUY });

/** A drawer with these lines already in it. */
function ledgerWith(...lines: JournalLine[]): Ledger {
  const l = new Ledger({ 1000: 100000 });
  l.lines = lines;
  l.drawer = { 1000: 100000 + lines.reduce((s, x) => s + x.actual, 0) / 1000 };
  return l;
}

/** The evening of a player who opens every line and corrects everything. */
function searchAll(ledger: Ledger): Evening {
  const ev = new Evening(ledger);
  for (const l of ev.lines) if (causeOf(l)) ev.fix(l);
  return ev;
}

/** Money of the branch the next morning, after everything the day has caused. */
function fundNextMorning(st: GameState): number {
  nextDay(st);
  morningOutcomes(st);
  return st.fund;
}

/** One zero too many on the first deposit of the day. */
function extraZero(): (s: OpSession) => boolean {
  let done = false;
  return (s) => {
    if (done || s.client.data.kind !== 'deposit' || s.step.t !== 'enter') return false;
    done = true;
    s.enter(`${String(s.solution()?.arg)}0`);
    return true;
  };
}

describe('what a difference looks like (П13)', () => {
  const lines = [line(1, 'deposit', 750000, 750000), usd(2, 300, USD_SELL), usd(3, 100, USD_BUY), line(4, 'withdraw', -650000, -650000)];
  it('names one note, a wrong rate and an extra zero', () => {
    expect(fingerprints(-200000, lines)).toContain('note');
    expect(fingerprints(-30000, lines)).toEqual(['rate']);
    expect(fingerprints(-9000000, [line(1, 'deposit', 10000000, 1000000)])).toEqual(['zero']);
    expect(fingerprints(-123000, lines)).toEqual([]);
    expect(fingerprints(0, lines)).toEqual([]);
  });
  it('sees two wrong rates together', () => {
    expect(fingerprints(-40000, [usd(1, 300, USD_SELL), usd(2, 100, USD_SELL)])).toEqual(['rate']);
  });
  it('does not blame the rate for an extra note, whatever it divides by', () => {
    const right = [usd(1, 100, USD_BUY), usd(2, 200, USD_BUY)];
    for (const d of DENOMS) expect(fingerprints(-d, right)).toEqual(['note']);
  });
  it('never suspects the vault', () => {
    expect(fingerprints(-9000000, [line(1, 'vault', 10000000, 10000000)])).toEqual([]);
  });
});

describe('the evening search', () => {
  it('knows what went wrong on a line', () => {
    expect(causeOf(line(1, 'deposit', 1000000, 1000000))).toBeNull();
    expect(causeOf(line(1, 'deposit', 1000000, 950000))).toBe('typed');
    expect(causeOf(line(1, 'withdraw', -650000, -655000))).toBe('extra');
    expect(causeOf(line(1, 'withdraw', -650000, -600000))).toBe('short');
    expect(causeOf(usd(1, 300, USD_SELL))).toBe('rate');
    expect(causeOf(usd(1, 300, USD_BUY, -300 * USD_BUY - 1000))).toBe('extra'); // the rate was right
    expect(causeOf(usd(1, 300, USD_SELL, -300 * USD_SELL - 5000))).toBe('rateAndNotes');
  });

  it('goes on until every guilty line is found, and the hint follows what is left', () => {
    const ev = new Evening(ledgerWith(line(1, 'deposit', 2500000, 250000), line(2, 'withdraw', -300000, -300000), line(3, 'deposit', 1000000, 950000), usd(4, 300, USD_SELL)));
    expect(ev.diff).toBe(-2330000);
    expect(ev.hints()).toEqual(['none']); // three mistakes at once look like nothing
    ev.fix(ev.lines[1] as JournalLine); // a good line cannot be "corrected"
    expect(ev.rest).toBe(-2330000);
    ev.fix(ev.lines[0] as JournalLine);
    expect(ev.rest).toBe(-80000);
    expect(ev.result()).toMatchObject({ diff: -2330000, found: false, rest: -80000, owed: 0 });
    ev.fix(ev.lines[3] as JournalLine);
    expect(ev.rest).toBe(-50000);
    expect(ev.hints()).toEqual(['note']);
    ev.fix(ev.lines[2] as JournalLine);
    expect(ev.result()).toEqual({ diff: -2330000, found: true, rest: 0, owed: 30000 });
  });

  it('a corrected record changes what must be in the drawer, a call to a client does not', () => {
    const ledger = ledgerWith(line(1, 'deposit', 2500000, 250000), line(2, 'withdraw', -300000, -350000));
    const ev = new Evening(ledger);
    expect(ev.expected).toBe(ledger.expected());
    ev.fix(ev.lines[0] as JournalLine);
    expect(ev.expected).toBe(ledger.expected() - 2250000);
    ev.fix(ev.lines[1] as JournalLine);
    expect(ev.rest).toBe(0);
    expect(ev.expected).toBe(ledger.actual() + ev.owed); // this part comes back tomorrow
  });

  it('what is found stays found when the tab is closed in the middle of the search', () => {
    const shift = new Shift(newGame(3), 'normal');
    shift.ledger = ledgerWith(line(1, 'deposit', 2500000, 250000), line(2, 'withdraw', -300000, -350000));
    const ev = new Evening(shift.ledger);
    ev.fix(ev.lines[0] as JournalLine);
    const again = new Evening(Shift.restore(shift.st, shift.save()).ledger);
    expect([again.diff, again.rest, again.expected]).toEqual([ev.diff, -50000, ev.expected]);
    again.fix(again.lines[1] as JournalLine);
    expect(again.result()).toEqual({ diff: -2300000, found: true, rest: 0, owed: 50000 });
  });

  it('a line about dollars says that the sum was rounded', () => {
    for (const odd of [true, false]) {
      const c = find(2, (x) => x.data.kind === 'exchange' && (x.data.usdTotal * USD_BUY) % 1000 !== 0 === odd);
      const s = new OpSession(c, new Ledger(PRESETS.normal.notes), 2, () => 600);
      while (!s.done) solve(s);
      const l = s.ledger.lines.find((x) => x.kind === 'exchange') as JournalLine;
      const usdTotal = c.data.kind === 'exchange' ? c.data.usdTotal : 0;
      expect(l.replay).toContain(`это ${fmt(usdTotal * USD_BUY)}`);
      expect(l.replay.includes('с округлением')).toBe(odd);
      expect(l.replay).toContain(`Выдали ${fmt(-l.amount)}.`);
    }
  });

  it('two mistakes that cancel each other leave nothing to search', () => {
    const ev = new Evening(ledgerWith(line(1, 'withdraw', -300000, -250000), line(2, 'deposit', 1000000, 950000)));
    expect(ev.diff).toBe(0);
    expect(ev.result()).toEqual(CLEAN);
  });

  it('the visor marks three lines at most, one of them guilty and never the vault', () => {
    const good = [1, 2, 3, 4, 5, 6].map((i) => line(i, 'deposit', 100000, 100000));
    for (let at = 0; at < good.length; at++) {
      const lines = [line(9, 'vault', 5000000, 5000000), ...good.map((l, i) => (i === at ? { ...l, actual: 50000 } : l))];
      const ids = new Evening(ledgerWith(...lines)).visor();
      expect(ids).toHaveLength(3);
      expect(ids).toContain(at + 1);
      expect(ids).not.toContain(9);
    }
    expect(new Evening(ledgerWith(line(1, 'deposit', 100000, 50000))).visor()).toEqual([1]);
    const ev = searchAll(ledgerWith(line(1, 'deposit', 100000, 50000), line(2, 'deposit', 100000, 100000)));
    expect(ev.visor()).toEqual([]); // nothing left to look for
  });

  it('a mistake corrected at the window is not a suspect and tells the truth in the evening', () => {
    const c = find(1, (x) => x.data.kind === 'deposit' && !x.data.mixedNote && !x.data.claimed);
    const ledger = new Ledger(PRESETS.normal.notes);
    const s = new OpSession(c, ledger, 1, () => 600);
    until(s, 'enter');
    const right = Number(s.solution()?.arg);
    s.enter(String(right - 100000 > 0 ? right - 100000 : right - 1000));
    expect(s.noticed).toBe(true);
    expect(causeOf(ledger.lines[0] as JournalLine)).toBeNull();
    expect(ledger.lines[0]?.amount).toBe(right);
    expect(ledger.lines[0]?.replay).toContain('исправили при клиенте');
  });
});

describe('money of the day', () => {
  it('a mistake found in the evening costs the clean-drawer bonus and nothing else, and never pays', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const clean = newGame(seed);
      const a = new Shift(clean, 'normal');
      playDay(a);
      closeDay(clean, a, CLEAN, []);

      const st = newGame(seed);
      const b = new Shift(st, 'normal');
      playDay(b, extraZero());
      const ev = searchAll(b.ledger);
      expect(ev.diff).toBeLessThan(0);
      expect(ev.result().found).toBe(true);
      const sum = closeDay(st, b, ev.result(), []);
      expect(sum.shortage).toBe(0);
      expect(sum.paid).toBe(0);
      expect(clean.fund - st.fund).toBe(100000);
      expect(fundNextMorning(st)).toBeLessThan(fundNextMorning(clean));
    }
  });

  it('whatever goes wrong, a careless day is never better paid than a perfect one', () => {
    const rng = new Rng(77);
    const careless = (s: OpSession): boolean => {
      if (!rng.chance(0.4)) return false;
      const sol = s.solution();
      const st = s.step;
      const before = s.rev;
      if (st.t === 'greet') s.greet(st.lang === 'uz' ? 'ru' : 'uz');
      else if (st.t === 'countIn' && st.pocket !== null && !st.resolved) s.resolvePocket('add');
      else if (st.t === 'enter') s.enter(rng.pick([`${String(sol?.arg)}0`, String(Number(sol?.arg) + 50000), String(Math.max(1000, Number(sol?.arg) - 1000)), String(Number(sol?.arg) + 1)]));
      else if (st.t === 'check') s.check(rng.chance(0.5) ? null : rng.int(0, st.rows.length - 1));
      else if (st.t === 'choose') s.choose(1);
      else if (st.t === 'talk') s.talk(rng.int(1, 2));
      else if (st.t === 'payout') {
        const sum = Math.max(1000, st.target + rng.pick([1000, 5000, 50000, 200000, -1000, -50000]));
        const tray = splitAmount(sum, DENOMS, s.ledger.drawer);
        if (!tray) return false;
        s.payout(tray);
      }
      return s.rev !== before;
    };
    let guilty = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const day = 1 + (seed % LAST_DAY);
      const make = (): GameState => Object.assign(newGame(seed), { day, fund: 700000, visorFound: day > 1 });
      const best = make();
      const a = new Shift(best, 'normal');
      playDay(a);
      expect(a.ledger.diff()).toBe(0);
      closeDay(best, a, CLEAN, []);

      const st = make();
      const b = new Shift(st, 'normal');
      playDay(b, careless);
      // every sum of the difference belongs to a line the player can find, one after another
      const ev = new Evening(b.ledger);
      if (ev.diff !== 0) {
        guilty++;
        for (let guard = 0; ev.rest !== 0 && guard < 20; guard++) {
          const marked = ev.lines.filter((l) => ev.visor().includes(l.id) && causeOf(l) && !l.fixed);
          expect(marked.length).toBeGreaterThan(0);
          ev.fix(marked[0] as JournalLine);
          expect(ev.hints().length).toBeGreaterThan(0);
        }
        expect(ev.rest).toBe(0);
      }
      const rec = rng.chance(0.5) ? ev.result() : { ...ev.result(), found: false, rest: ev.diff, owed: 0 };
      closeDay(st, b, rec, []);
      expect(st.fund).toBeGreaterThanOrEqual(0);
      expect(fundNextMorning(st)).toBeLessThanOrEqual(fundNextMorning(best));
    }
    expect(guilty).toBeGreaterThan(60); // otherwise this test proves nothing
  });

  it('only the part nobody explained is lost, and the button names the same sum', () => {
    const st = Object.assign(newGame(8), { day: 2, fund: 3000000 });
    const shift = new Shift(st, 'normal');
    playDay(shift);
    const rec = { diff: -2330000, found: false, rest: -80000, owed: 30000 };
    const asked = dayMoney(st, shift, { diff: -80000, found: false, rest: -80000, owed: 0 }).paid;
    const before = st.fund;
    const sum = closeDay(st, shift, rec, []);
    expect(asked).toBe(80000);
    expect(sum).toMatchObject({ shortage: 80000, paid: 80000, cleanBonus: 0 });
    expect(sum.fund).toBe(before + sum.income + sum.bonus - 80000 + 500000); // + the manager's gift of day 2
    // the clients bring back what they owe: a message, not money for the fund
    nextDay(st);
    const news = morningOutcomes(st);
    expect(news).toHaveLength(1);
    expect(news[0]).toMatchObject({ fund: 0 });
    expect(news[0]?.text).toContain('30\u00a0000');
    expect(news[0]?.text).not.toMatch(/фонд не пострадал/); // it has just paid 80 000
    expect(st.fund).toBe(sum.fund);
    expect(st.history.at(-1)).toMatchObject({ diff: -2330000, rest: -80000, found: false }); // the week table shows what was left, not what was found
  });

  it('the fund is called unhurt only when nothing was left to pay', () => {
    const st = Object.assign(newGame(8), { day: 2, fund: 3000000 });
    const shift = new Shift(st, 'normal');
    playDay(shift);
    closeDay(st, shift, { diff: -30000, found: true, rest: 0, owed: 30000 }, []);
    nextDay(st);
    expect(morningOutcomes(st)[0]?.text).toContain('фонд не пострадал');
  });

  it('a beginner always has something to spend on the first evening', () => {
    const st = newGame(4);
    const shift = new Shift(st, 'normal');
    playDay(shift, extraZero());
    const diff = shift.ledger.diff();
    const sum = closeDay(st, shift, { diff, found: false, rest: diff, owed: 0 }, []);
    expect(sum.shortage).toBe(-diff);
    expect(st.fund).toBe(200000);
    expect(sum.paid).toBeLessThan(sum.shortage);
  });

  it('a morning message names the sum that has really left the fund', () => {
    const st = Object.assign(newGame(1), { day: 4, fund: 401000, outcomes: [{ day: 4, text: 'a', fund: -2000000, score: -0.3 }, { day: 5, text: 'b', fund: 0, score: 0 }] });
    expect(morningOutcomes(st).map((o) => o.fund)).toEqual([-401000]);
    expect(st.fund).toBe(0);
    expect(st.outcomes).toHaveLength(1);
  });

  it('the exam cannot move the real drawer, and its silent mistakes count', () => {
    const st = Object.assign(newGame(12), { day: 5, visorFound: true });
    const shift = new Shift(st, 'normal');
    playDay(shift, (s) => {
      if (!s.client.exam || s.client.data.kind !== 'deposit' || s.step.t !== 'enter') return false;
      s.enter(`${String(s.solution()?.arg)}0`); // the client will not complain about this
      return true;
    });
    expect(shift.examResults).toEqual([false, true, true, true, true]);
    expect(shift.ledger.diff()).toBe(0);
    expect(shift.ledger.lines.every((l) => !/К-09/.test(l.ticket))).toBe(true);
    expect(shift.outcomes).toEqual([]);
    const sum = closeDay(st, shift, CLEAN, []);
    expect(sum.served).toBe(8);
    expect(sum.examScore).toBe(4);
    expect(sum.events.join(' ')).toContain('верно 4 из 5');
    expect(st.rank).toBe('cashier');
  });

  it('the experience shown never exceeds what the next level needs', () => {
    const st = Object.assign(newGame(3), { day: 5, xp: 140 });
    const shift = new Shift(st, 'normal');
    playDay(shift);
    const sum = closeDay(st, shift, CLEAN, []);
    expect(sum.levelAfter).toBeGreaterThan(sum.levelBefore);
    expect(st.xp).toBeLessThan(150 + (st.level - 1) * 60);
  });

  it('the task of the day is checked, not just announced', () => {
    const four = Object.assign(newGame(9), { day: 4 });
    const polite = new Shift(four, 'normal');
    playDay(polite);
    expect(closeDay(four, polite, CLEAN, []).taskDone).toBe(true);

    const st = Object.assign(newGame(9), { day: 4 });
    const deaf = new Shift(st, 'normal');
    playDay(deaf, (s) => {
      if (s.step.t !== 'greet') return false;
      s.greet(s.step.lang === 'uz' ? 'ru' : 'uz');
      return true;
    });
    expect(closeDay(st, deaf, CLEAN, []).taskDone).toBe(false);

    const five = Object.assign(newGame(9), { day: 5 });
    const last = new Shift(five, 'normal');
    playDay(last);
    expect(closeDay(five, last, { diff: -5000, found: false, rest: -5000, owed: 0 }, []).taskDone).toBe(false);
    const one = newGame(9);
    const first = new Shift(one, 'normal');
    playDay(first);
    expect(closeDay(one, first, CLEAN, []).taskDone).toBeNull(); // no task on day 1
  });

  it('mistakes of the last days are still told after the week', () => {
    const c = find(5, (x) => x.data.kind === 'withdraw' && x.data.trap === 'face');
    const st = Object.assign(newGame(2), { day: 5 });
    const shift = new Shift(st, 'normal');
    const e = { client: c, state: 'window' as const, x: 6, y: 0, tx: 6, ty: 0, seated: false, seat: null, patienceLeft: 100, wentRed: false, angry: false };
    shift.entries.push(e);
    const s = new OpSession(c, shift.ledger, 5, () => 600);
    shift.session = s;
    s.greet(c.person.lang);
    s.check(null); // a stranger gets the money
    while (!s.done) solve(s);
    shift.completeSession();
    st.outcomes.push(...shift.outcomes);
    const pay = find(3, (x) => x.op === 'utility');
    const d = pay.data;
    if (d.kind !== 'utility') throw new Error('not a bill');
    st.followUps.push({ day: 7, client: { ...pay, op: 'complaint', data: { kind: 'complaint', refDay: 5, refAccount: d.account, typedAccount: '10000000', amount: d.amount } } });
    const news = lateNews(st);
    expect(news).toHaveLength(2);
    expect(news[0]).toContain('чужому человеку');
    expect(news[1]).toContain('чужой лицевой счёт');
    expect(lateNews(newGame(1))).toEqual([]);
  });

  it('a payout that is too big stays silent, one that is too small does not', () => {
    const c = find(1, (x) => x.data.kind === 'withdraw' && x.data.trap === 'none' && !x.strict);
    const ledger = new Ledger(PRESETS.normal.notes);
    const s = new OpSession(c, ledger, 1, () => 600);
    until(s, 'payout');
    const target = s.step.t === 'payout' ? s.step.target : 0;
    s.payout(fromDrawer(s, target + 5000));
    expect(s.hidden).toEqual(['overPaid']);
    expect(s.why).toEqual([]);
    expect(s.feedback.map((f) => f.text).join(' ')).not.toMatch(/лишн|больше/);
    expect(notesTotal(ledger.drawer)).toBe(ledger.expected() - 5000);
  });
});
