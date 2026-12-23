import { addDays, dayDate, dayPlan, fmtDate } from './calendar';
import { splitAmount, type Notes } from './money';
import { comparableTraits, impostor, nearName, randomPerson, restyle } from './people';
import { hashSeed, Rng } from './rng';
import type { Client, ExchangeData, Face, OpKind, UtilityData, WithdrawData } from './types';

const STREETS = ['ул. Абрикосовая', 'ул. Гранатовая', 'ул. Мятная', 'ул. Садовая', 'ул. Ремесленников', 'ул. Ивовая', 'ул. Тенистая', 'ул. Родниковая'];
const PROVIDERS: Record<string, string> = { '10': 'Электроэнергия', '20': 'Газ', '30': 'Вода' };

/** Deterministic address the system shows for any 8-digit account number. */
export function addressFor(account: string): string {
  const h = hashSeed('addr', account);
  const street = STREETS[h % STREETS.length] ?? STREETS[0];
  const house = 1 + ((h >>> 5) % 40);
  const flat = 1 + ((h >>> 11) % 60);
  return `${street}, ${house}, кв. ${flat}`;
}

export function providerFor(account: string): string | null {
  return PROVIDERS[account.slice(0, 2)] ?? null;
}

function docNumber(rng: Rng): string {
  const L = 'ABCDEFGHKM';
  return `A${L[rng.int(0, L.length - 1)]}${rng.int(1000000, 9999999)}`;
}

function ticket(n: number): string {
  return `К-${String(n).padStart(3, '0')}`;
}

function makeWithdraw(rng: Rng, day: number, trap: WithdrawData['trap'], amount?: number): { data: WithdrawData; face: Face } {
  const p = randomPerson(rng);
  const today = dayDate(day);
  const valid = fmtDate(addDays(today, rng.int(200, 3000)));
  const amt = amount ?? rng.pick([300000, 450000, 650000, 1200000, 2500000, 3800000, 5000000, 7350000, 12000000]);
  const recordFace = p.face;
  let docFace = restyle(rng, p.face);
  let liveFace = restyle(rng, p.face);
  let docName = p.name;
  let expires = valid;
  if (trap === 'expired') expires = fmtDate(addDays(today, -1));
  if (trap === 'face') {
    // someone else came with the owner's document: the live face differs in one stable trait,
    // and only in a trait that is visible on both portraits (two pixels of an ear on a phone are not)
    liveFace = impostor(rng, liveFace, comparableTraits(docFace, liveFace).filter((t) => t !== 'ears')).face;
  }
  if (trap === 'name') docName = nearName(rng, p.name);
  const pref: WithdrawData['pref'] = rng.chance(0.25) ? (rng.chance(0.5) ? 'large' : 'small') : 'none';
  return {
    face: liveFace,
    data: {
      kind: 'withdraw',
      amount: amt,
      balance: amt + rng.int(1, 40) * 250000,
      doc: { name: docName, face: docFace, expires, number: docNumber(rng) },
      record: { name: p.name, face: recordFace },
      trap,
      pref,
    },
  };
}

function makeDeposit(rng: Rng, opts: { mixed?: boolean; claimed?: boolean; fixed?: Notes }): { stack: Notes; mixedNote: number | null; claimed: number | null } {
  const stack: Notes = opts.fixed ? { ...opts.fixed } : {};
  if (!opts.fixed) {
    const d = rng.pick([50000, 100000, 200000, 200000]);
    stack[d] = rng.int(3, 30);
  }
  let mixedNote: number | null = null;
  if (opts.mixed) {
    const main = Number(Object.keys(stack)[0]);
    mixedNote = main === 200000 ? 20000 : main === 100000 ? 10000 : 5000;
    stack[mixedNote] = 1;
  }
  let claimed: number | null = null;
  if (opts.claimed) {
    // client believes the stack is rounder than it is: one note short
    const main = Number(Object.keys(stack)[0]);
    const total = main * (stack[main] ?? 0);
    claimed = total + main;
  }
  return { stack, mixedNote, claimed };
}

function makeExchange(rng: Rng): ExchangeData {
  const usdTotal = rng.pick([100, 150, 200, 300, 400, 500, 700, 850]);
  const usd = splitAmount(usdTotal, [100, 50, 20, 10]) ?? { 100: 1 };
  return { kind: 'exchange', usd, usdTotal };
}

function makeUtility(rng: Rng): UtilityData {
  const code = rng.pick(['10', '20', '30']);
  const account = code + String(rng.int(100000, 999999));
  const amount = rng.pick([48000, 73000, 95000, 126000, 154000, 212000]);
  const cash = splitAmount(roundUpCash(amount), [100000, 50000, 20000, 10000, 5000, 2000, 1000]) ?? {};
  return { kind: 'utility', account, provider: PROVIDERS[code] ?? '', address: addressFor(account), amount, cash };
}

function roundUpCash(a: number): number {
  // people bring round money: exact up to the nearest 1 000 (all amounts are multiples of 1 000 anyway)
  return a;
}

interface Spec {
  op: OpKind;
  trap?: WithdrawData['trap'];
  mixed?: boolean;
  claimed?: boolean;
  amount?: number;
  fixed?: Notes;
  lang?: 'uz' | 'ru' | 'en';
  age?: 0 | 1 | 2;
}

function build(rng: Rng, day: number, n: number, s: Spec, arriveAt: number, exam = false): Client {
  const person = randomPerson(rng, { ...(s.age !== undefined ? { age: s.age } : {}), ...(s.lang ? { lang: s.lang } : {}) });
  let data: Client['data'];
  if (s.op === 'withdraw') {
    const w = makeWithdraw(rng, day, s.trap ?? 'none', s.amount);
    data = w.data;
    person.name = w.data.record.name;
    person.face = w.face;
  } else if (s.op === 'deposit') {
    const d = makeDeposit(rng, { ...(s.mixed ? { mixed: true } : {}), ...(s.claimed ? { claimed: true } : {}), ...(s.fixed ? { fixed: s.fixed } : {}) });
    data = { kind: 'deposit', ...d, owner: person.name };
  } else if (s.op === 'exchange') {
    data = makeExchange(rng);
  } else {
    data = makeUtility(rng);
  }
  const old = person.face.age === 2;
  return {
    id: `d${day}-${n}${exam ? 'x' : ''}`,
    ticket: ticket(n),
    person,
    op: s.op,
    data,
    arriveAt,
    patience: (old ? 130 : 160) + rng.int(-15, 15),
    strict: rng.chance(0.4),
    priority: old && rng.chance(0.5),
    ...(exam ? { exam: true } : {}),
  };
}

/** Arrival minutes after opening: quiet first hour, waves after. */
function arrivals(rng: Rng, count: number, span: number, lunch: boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    let t = Math.round(((i + 0.3 + rng.next() * 0.6) / count) * (span - 20));
    if (lunch && t >= 240 && t < 300) t = 300 + (t - 240);
    out.push(Math.min(span - 15, t));
  }
  return out.sort((a, b) => a - b);
}

export function generateDay(day: number, seed: number): Client[] {
  const rng = new Rng(hashSeed('day', day, seed));
  const plan = dayPlan(day);
  const span = plan.close - plan.open;
  const times = arrivals(rng, plan.clients, span, plan.lunch);
  const specs: Spec[] = [];
  if (day === 1) {
    specs.push(
      { op: 'deposit', fixed: { 200000: 5 }, age: 2, lang: 'ru' },
      { op: 'withdraw', amount: 650000, lang: 'ru' },
      { op: 'deposit', fixed: { 200000: 8 }, mixed: true, lang: 'uz' },
      { op: 'deposit' },
      { op: 'withdraw' },
      { op: 'deposit', fixed: { 50000: 19 }, claimed: true, lang: 'ru' },
      { op: 'withdraw' },
    );
    // the first three arrive close together so the queue appears
    times.splice(0, times.length, 2, 6, 40, 62, 95, 150, 190);
  } else {
    const ops = plan.ops;
    for (let i = 0; i < plan.clients; i++) {
      if (plan.newOp && i < 2) {
        specs.push({ op: plan.newOp });
        continue;
      }
      const op = rng.pick(ops.filter((o) => o !== plan.newOp || rng.chance(0.5)));
      specs.push({ op });
    }
    // traps by day
    const withdraws = specs.map((s, i) => (s.op === 'withdraw' ? i : -1)).filter((i) => i >= 0);
    const deposits = specs.map((s, i) => (s.op === 'deposit' ? i : -1)).filter((i) => i >= 0);
    const trapAt = (list: number[], k: number): Spec | undefined => (list.length > k ? specs[list[k] as number] : undefined);
    if (day === 2) {
      const s = trapAt(withdraws, 0) ?? specs[specs.length - 1];
      if (s) Object.assign(s, { op: 'withdraw', trap: 'expired' });
    }
    if (day >= 3) {
      const s = trapAt(withdraws, 0);
      if (s) s.trap = day === 3 ? 'face' : rng.pick(['face', 'expired', 'name'] as const);
      const m = trapAt(deposits, 0);
      if (m) m.mixed = true;
    }
    if (day >= 4) {
      const c = trapAt(deposits, 1);
      if (c) c.claimed = true;
    }
    // novelties arrive in the quiet first hour
    if (plan.newOp) {
      times[0] = 3;
      times[1] = Math.min(times[1] ?? 20, 25);
    }
  }
  return specs.map((s, i) => build(rng, day, i + 1, s, times[i] ?? i * 30));
}

/** Day 5 exam: one situation per action. */
export function generateExam(seed: number): Client[] {
  const rng = new Rng(hashSeed('exam', seed));
  const specs: Spec[] = [
    { op: 'deposit', fixed: { 100000: 12 }, mixed: true },
    { op: 'withdraw', trap: 'face' },
    { op: 'utility' },
    { op: 'exchange' },
    { op: 'withdraw', trap: 'expired' },
  ];
  return specs.map((s, i) => build(rng, 5, 90 + i, s, 0, true));
}

export const _test = { addressFor, makeDeposit };
