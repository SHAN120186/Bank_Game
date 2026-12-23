import { LAST_DAY } from './calendar';
import { dayScore, halfStars, nextStars, xpForLevel } from './rating';
import type { Outcome, Shift } from './shift';
import type { GameState } from './state';

export interface Reconcile {
  diff: number; // actual - expected
  found: boolean;
}

export interface DaySummary {
  day: number;
  served: number;
  left: number;
  refused: number;
  meanStars: number;
  score: number;
  starsBefore: number;
  starsAfter: number;
  income: number;
  bonus: number;
  cleanCash: boolean;
  shortage: number;
  fromBonus: number;
  fromFund: number;
  xp: number;
  levelBefore: number;
  levelAfter: number;
  hallNote: string;
  events: string[];
  examPassed: boolean | null;
  examScore: number | null;
}

/** Apply the morning outcomes scheduled for today; returns them for display. */
export function morningOutcomes(st: GameState): Outcome[] {
  const list = st.outcomes.filter((o) => o.day === st.day);
  st.outcomes = st.outcomes.filter((o) => o.day !== st.day);
  for (const o of list) st.fund = Math.max(0, st.fund + o.fund);
  return list;
}

export function closeDay(st: GameState, shift: Shift, rec: Reconcile, todaysOutcomes: Outcome[]): DaySummary {
  const res = shift.results;
  const servedList = res.filter((r) => !r.left);
  const stars = res.map((r) => r.stars);
  const mods = [...shift.modifiers, ...todaysOutcomes.map((o) => o.score)];
  if (rec.diff !== 0) mods.push(rec.found ? -0.1 : -0.3);
  const score = dayScore(stars, mods);
  const starsBefore = st.stars;
  st.stars = nextStars(st.stars, score);

  const income = servedList.reduce((a, r) => a + r.income, 0);
  const bonus = Math.round(servedList.filter((r) => r.stars >= 4).reduce((a, r) => a + r.income * 0.1, 0) / 1000) * 1000;
  let xp = servedList.reduce((a, r) => a + r.xp, 0);

  // shortage: first the day's bonus, then the branch fund (never below zero)
  const shortage = rec.diff < 0 ? -rec.diff : 0;
  const fromBonus = Math.min(bonus, shortage);
  let fund = st.fund + income;
  const fromFund = Math.min(fund, shortage - fromBonus);
  fund -= fromFund;
  st.fund = fund;
  st.money += bonus - fromBonus;
  const cleanCash = rec.diff === 0;
  if (cleanCash) {
    st.money += 100000;
    xp += 30;
  }
  for (const o of shift.outcomes) st.outcomes.push(o);
  if (rec.diff < 0 && rec.found) {
    st.outcomes.push({ day: st.day + 1, text: `Клиент, которому вчера переплатили, принёс ${fmt(shortage)} сум. Деньги вернулись в фонд.`, fund: shortage, score: 0 });
  }
  if (rec.diff > 0 && !rec.found) {
    st.outcomes.push({ day: st.day + 1, text: 'Вчерашний излишек ушёл в банк. Клиент, которому не додали, может вернуться.', fund: 0, score: 0 });
  }

  const levelBefore = st.level;
  st.xp += xp;
  while (st.xp >= xpForLevel(st.level)) {
    st.xp -= xpForLevel(st.level);
    st.level++;
  }

  const events: string[] = [];
  let examPassed: boolean | null = null;
  let examScore: number | null = null;
  if (st.day === 1) {
    st.visorFound = true;
  }
  if (st.day === 2) {
    st.terminalFixed = true;
    st.fund += 500000;
    events.push('Ильхом-ака починил терминал очереди: ждать стало легче.');
    events.push('Управляющий дал 500 000 сум: «Сделай, чтобы людям было где сесть».');
  }
  if (shift.examResults.length) {
    examScore = shift.examResults.filter(Boolean).length;
    examPassed = true; // the exam cannot be failed; mistakes only cost XP
    st.examScore = examScore;
    st.rank = 'cashier';
    st.xp += examScore * 20;
    st.fund += 1000000;
    events.push(`Экзамен: ${examScore} из 5 без ошибок. Звание «Кассир»! Грант отделению — 1 000 000 сум.`);
  }

  const seatedSaved = res.filter((r) => !r.left).length;
  const hallNote = res.some((r) => r.left) ? `Ушли, не дождавшись: ${res.filter((r) => r.left).length}. Стулья и уют держат очередь.` : `Никто не ушёл из очереди (${seatedSaved} обслужено).`;

  delete st.shift;
  delete st.today;
  st.closedDay = st.day;
  st.history.push({ day: st.day, served: servedList.length, left: res.length - servedList.length, score, stars: st.stars, earned: income, diff: rec.diff, found: rec.found });

  return {
    day: st.day,
    served: servedList.length,
    left: res.length - servedList.length,
    refused: servedList.filter((r) => r.refused).length,
    meanStars: stars.length ? stars.reduce((a, b) => a + b, 0) / stars.length : 0,
    score,
    starsBefore: halfStars(starsBefore),
    starsAfter: halfStars(st.stars),
    income,
    bonus,
    cleanCash,
    shortage,
    fromBonus,
    fromFund,
    xp,
    levelBefore,
    levelAfter: st.level,
    hallNote,
    events,
    examPassed,
    examScore,
  };
}

export function nextDay(st: GameState): boolean {
  if (st.day >= LAST_DAY) return false;
  st.day++;
  return true;
}

function fmt(n: number): string {
  return n.toLocaleString('ru-RU').replace(/\u00a0/g, '\u202f');
}
