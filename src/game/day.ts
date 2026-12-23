import { dayPlan, LAST_DAY } from './calendar';
import { providerFor } from './clients';
import type { Reconcile } from './evening';
import { fmtSum } from './money';
import { dayScore, halfStars, nextStars, xpForLevel } from './rating';
import type { Outcome, Shift } from './shift';
import type { GameState } from './state';

export interface DaySummary extends DayMoney {
  day: number;
  served: number;
  left: number;
  refused: number;
  meanStars: number;
  score: number;
  starsBefore: number;
  starsAfter: number;
  /** after everything above */
  fund: number;
  xp: number;
  levelBefore: number;
  levelAfter: number;
  /** null: no task today */
  taskDone: boolean | null;
  hallNote: string;
  events: string[];
  examScore: number | null;
}

/** For a drawer that matched the journal without any search. */
export const CLEAN_BONUS = 100000;
/** The first evening shop always has something to buy, whatever happened to the cash. */
const FIRST_EVENING_FUND = 200000;
const TASK_XP = 30;
/** What the manager gives the branch: after day 2 and after the exam. */
const FURNITURE_GRANT = 500000;
const EXAM_GRANT = 1000000;

/** Pay the outcomes that fell due today. The returned `fund` is what really moved: the fund never goes below zero. */
export function morningOutcomes(st: GameState): Outcome[] {
  const list = st.outcomes.filter((o) => o.day === st.day);
  st.outcomes = st.outcomes.filter((o) => o.day !== st.day);
  return list.map((o) => {
    const moved = Math.max(-st.fund, o.fund);
    st.fund += moved;
    return { ...o, fund: moved };
  });
}

export interface DayMoney {
  income: number;
  /** for clients who gave 4-5 stars */
  bonus: number;
  /** for a drawer that matched the journal at once */
  cleanBonus: number;
  /** the part of the shortage nobody explained */
  shortage: number;
  /** what the branch really pays for it: the fund never goes below zero, the bank covers the rest */
  paid: number;
}

/** Everything the closing of the day does to the fund. */
export function dayMoney(st: GameState, shift: Shift, rec: Reconcile): DayMoney {
  const served = shift.results.filter((r) => !r.left);
  const income = served.reduce((a, r) => a + r.income, 0);
  const bonus = Math.round(served.filter((r) => r.stars >= 4).reduce((a, r) => a + r.income * 0.1, 0) / 1000) * 1000;
  const cleanBonus = rec.diff === 0 ? CLEAN_BONUS : 0;
  const shortage = Math.max(0, -rec.rest);
  const keep = st.day === 1 ? FIRST_EVENING_FUND : 0;
  const paid = Math.min(shortage, Math.max(0, st.fund + income + bonus + cleanBonus - keep));
  return { income, bonus, cleanBonus, shortage, paid };
}

export function closeDay(st: GameState, shift: Shift, rec: Reconcile, todaysOutcomes: Outcome[]): DaySummary {
  const res = shift.results;
  const served = res.filter((r) => !r.left);
  const left = res.length - served.length;
  const stars = res.map((r) => r.stars);
  const mods = [...shift.modifiers, ...todaysOutcomes.map((o) => o.score)];
  if (rec.diff !== 0) mods.push(rec.found ? -0.1 : -0.3);
  const score = dayScore(stars, mods);
  const starsBefore = st.stars;
  st.stars = nextStars(st.stars, score);

  const money = dayMoney(st, shift, rec);
  st.fund += money.income + money.bonus + money.cleanBonus - money.paid;

  for (const o of shift.outcomes) st.outcomes.push(o);
  if (rec.owed > 0) st.outcomes.push({ day: st.day + 1, text: `Лишние ${fmtSum(rec.owed)} принесли: ${money.shortage ? 'эта часть недостачи закрыта.' : 'недостача закрыта, фонд не пострадал.'}`, fund: 0, score: 0 });

  const events: string[] = [];
  let examScore: number | null = null;
  if (st.day === 1) st.visorFound = true;
  if (st.day === 2) {
    st.terminalFixed = true;
    st.fund += FURNITURE_GRANT;
    events.push('Мастер Ильхом\u2011ака починил терминал с талонами: ждать стало легче.');
    events.push(`Управляющий дал отделению ${fmtSum(FURNITURE_GRANT)}: «Сделай, чтобы людям было где сесть».`);
  }
  if (shift.examResults.length) {
    examScore = shift.examResults.filter(Boolean).length; // the exam cannot be failed; mistakes only cost experience
    st.examScore = examScore;
    st.rank = 'cashier';
    st.fund += EXAM_GRANT;
    events.push(`Экзамен: верно ${examScore} из ${shift.examResults.length}. Звание «Кассир»! Отделению дали ${fmtSum(EXAM_GRANT)}.`);
  }

  const task = dayPlan(st.day).task;
  const taskDone = !task ? null : task.kind === 'langs' ? served.filter((r) => r.inLang).length >= 3 : money.shortage === 0;

  const xp = served.reduce((a, r) => a + r.xp, 0) + (rec.diff === 0 ? 30 : 0) + (taskDone ? TASK_XP : 0) + (examScore ?? 0) * 20;
  const levelBefore = st.level;
  st.xp += xp;
  while (st.xp >= xpForLevel(st.level)) {
    st.xp -= xpForLevel(st.level);
    st.level++;
  }

  delete st.shift;
  delete st.today;
  st.closedDay = st.day;
  st.history.push({ day: st.day, served: served.length, left, score, stars: st.stars, earned: money.income, diff: rec.diff, rest: rec.rest, found: rec.found });

  return {
    day: st.day,
    served: served.length,
    left,
    refused: served.filter((r) => r.refused).length,
    meanStars: stars.length ? stars.reduce((a, b) => a + b, 0) / stars.length : 0,
    score,
    starsBefore: halfStars(starsBefore),
    starsAfter: halfStars(st.stars),
    ...money,
    fund: st.fund,
    xp,
    levelBefore,
    levelAfter: st.level,
    taskDone,
    hallNote: left ? 'На стульях и в уютном зале люди ждут дольше.' : '',
    events,
    examScore,
  };
}

export function nextDay(st: GameState): boolean {
  if (st.day >= LAST_DAY) return false;
  st.day++;
  return true;
}

/** Mistakes of the last days whose consequences would come after the week: told on the final screen. */
export function lateNews(st: GameState): string[] {
  const out = st.outcomes.filter((o) => o.day > LAST_DAY).map((o) => o.text);
  for (const f of st.followUps) {
    if (f.day <= LAST_DAY || f.client.data.kind !== 'complaint') continue;
    out.push(`Клиент ${f.client.person.name} придёт с уведомлением о долге (${(providerFor(f.client.data.refAccount) ?? 'услуги').toLowerCase()}): платёж ушёл на чужой лицевой счёт.`);
  }
  return out;
}
