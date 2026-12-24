// Playtest log: what a tester did, kept only on their device, turned into a plain-text report
// they send by hand. No names, no network, no personal data: only game facts and timings.
import { OP_LABEL } from './calendar';
import { fmt } from './money';
import type { Hidden, OpKind } from './types';

export const LOG_KEY = 'bank-teller-playlog-v1';

export interface ClientLog {
  day: number;
  ticket: string;
  op: OpKind;
  /** real seconds at the window */
  sec: number;
  /** real seconds per step type */
  steps: Record<string, number>;
  stars: number;
  reasons: string[];
  hints: number;
  /** times the game said "no" (warn/bad feedback) */
  slips: number;
  hidden: Hidden[];
  noticed: boolean;
  /** a rude answer or a false alarm */
  offended?: boolean;
  refused?: boolean;
  left?: boolean;
  exam?: boolean;
}

export interface DayLog {
  day: number;
  served: number;
  left: number;
  meanStars: number;
  diff: number;
  /** the part of it nobody explained */
  rest?: number;
  found: boolean;
  reconSec: number;
  /** visor hints used in the evening */
  reconHints?: number;
  /** missing until the shop has been closed for the day */
  bought?: string[];
}

export interface NoteLog {
  day: number;
  where: string;
  text: string;
}

export interface PlayLog {
  v: 1;
  device: string;
  /** build stamp(s) this tester played, in order */
  build?: string;
  runs: number;
  /** times the game went on from a save: the client at the window starts anew, and the seconds before are lost */
  resumed?: number;
  /** real seconds of active play */
  playSec: number;
  lastScreen: string;
  lastDay: number;
  clients: ClientLog[];
  days: DayLog[];
  /** the evening recount that is still going on: a reload must not hide its seconds and hints, nor a player who has stopped there */
  recon?: { day: number; sec: number; hints: number };
  notes: NoteLog[];
}

export function emptyLog(device = ''): PlayLog {
  return { v: 1, device, runs: 0, playSec: 0, lastScreen: 'title', lastDay: 0, clients: [], days: [], notes: [] };
}

/** Remember which build is being played; a change mid-test stays visible in the report. */
export function noteBuild(log: PlayLog, id: string): void {
  if (!log.build) log.build = id;
  else if (!log.build.endsWith(id)) log.build += ` → ${id}`;
}

/** What this tab has last read or written of the report: anything else was put there by another tab. */
let known: string | null = null;

export function loadLog(storage: Pick<Storage, 'getItem'> | null): PlayLog | null {
  try {
    const raw = storage?.getItem(LOG_KEY) ?? null;
    known = raw;
    if (!raw) return null;
    const v = JSON.parse(raw) as PlayLog;
    return v && v.v === 1 && Array.isArray(v.clients) ? v : null;
  } catch {
    return null;
  }
}

/** false: private mode or a full storage, the report lives only in memory. */
export function saveLog(storage: Pick<Storage, 'setItem'> | null, log: PlayLog): boolean {
  try {
    const raw = JSON.stringify(log);
    storage?.setItem(LOG_KEY, raw);
    known = raw;
    return !!storage;
  } catch {
    return false;
  }
}

/** Another tab has written to the report since. */
export function logChangedElsewhere(storage: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const raw = storage?.getItem(LOG_KEY) ?? null;
    return raw !== null && raw !== known;
  } catch {
    return false;
  }
}

/** A reloaded day goes on from the last served client: whoever left after that save is still in the hall and must not be counted twice. */
export function forgetUnsaved(log: PlayLog, day: number, gone: string[]): void {
  let i = log.clients.length;
  while (i > 0 && log.clients[i - 1]?.left) i--;
  log.clients = log.clients.filter((c, j) => j < i || c.day !== day || gone.includes(c.ticket));
}

export const STEP_LABEL: Record<string, string> = {
  greet: 'приветствие',
  countIn: 'пересчёт денег',
  enter: 'ввод суммы/счёта',
  check: 'проверка данных',
  choose: 'выбор курса',
  payout: 'выдача купюр',
  talk: 'разговор',
};

/** Mistakes the client does not mention, in plain words. */
export const HIDDEN_LABEL: Record<Hidden, string> = {
  wrongPerson: 'деньги выданы по чужому документу',
  expiredServed: 'деньги выданы по просроченному документу',
  wrongAccount: 'платёж ушёл на чужой лицевой счёт',
  overTyped: 'записано больше, чем насчитала машинка',
  wrongRate: 'деньги посчитаны не по тому курсу',
  overPaid: 'клиенту отдали больше, чем нужно',
};

export const SCREEN_LABEL: Record<string, string> = {
  title: 'титульный экран',
  morning: 'утро',
  shift: 'смена',
  reconcile: 'сверка',
  results: 'итоги дня',
  evening: 'вечер',
  build: 'обустройство зала',
  final: 'финал недели',
};

function mmss(sec: number): string {
  const s = Math.round(sec);
  if (s < 60) return `${s} с`;
  return `${Math.floor(s / 60)} мин ${String(s % 60).padStart(2, '0')} с`;
}

function one(n: number): string {
  return n.toFixed(1).replace('.', ',');
}

/** Plain-text report a tester pastes into a messenger. Russian, readable without the game. */
export function summarize(log: PlayLog): string {
  const out: string[] = [];
  const served = log.clients.filter((c) => !c.left && !c.exam);
  const left = log.clients.filter((c) => c.left);
  const exam = log.clients.filter((c) => c.exam);
  out.push('Отчёт о прохождении «Касса» (прототип первой недели)');
  out.push(`Сборка: ${log.build || 'неизвестна'}`);
  out.push(`Устройство: ${log.device || 'неизвестно'}`);
  out.push(`Активной игры: ${mmss(log.playSec)} · где остановка: день ${log.lastDay || '—'}, ${SCREEN_LABEL[log.lastScreen] ?? log.lastScreen} · игра начата заново (раз): ${Math.max(0, log.runs - 1)}${log.resumed ? ` · продолжена с сохранения (раз): ${log.resumed}` : ''}`);
  // whoever has left gives one star, here as in the results of the day
  const rated = [...served, ...left];
  const mean = rated.reduce((a, c) => a + c.stars, 0) / Math.max(1, rated.length);
  out.push(`Клиенты — обслужено: ${served.length}, не дождались и ушли: ${left.length}${rated.length ? ` · средняя оценка ${one(mean)}★` : ''}`);

  // where time goes: mean real seconds per step type, slowest first
  const tot: Record<string, { sum: number; n: number }> = {};
  for (const c of served) for (const [k, v] of Object.entries(c.steps)) {
    const t = (tot[k] ??= { sum: 0, n: 0 });
    t.sum += v;
    t.n++;
  }
  const slow = Object.entries(tot)
    .map(([k, t]) => [k, t.sum / t.n] as const)
    .sort((a, b) => b[1] - a[1]);
  if (slow.length) out.push(`Время на шаг (в среднем): ${slow.map(([k, v]) => `${STEP_LABEL[k] ?? k} ${Math.round(v)} с`).join('; ')}`);

  const byOp: Partial<Record<OpKind, number[]>> = {};
  for (const c of served) (byOp[c.op] ??= []).push(c.sec);
  const opLine = Object.entries(byOp).map(([op, xs]) => `${OP_LABEL[op as OpKind]} ${Math.round(xs.reduce((a, b) => a + b, 0) / xs.length)} с (×${xs.length})`);
  if (opLine.length) out.push(`Время на клиента: ${opLine.join('; ')}`);

  const noticed = served.filter((c) => c.noticed);
  out.push(`Ошибки, замеченные клиентом: ${noticed.length}${noticed.length ? ` (${noticed.map((c) => `д${c.day} ${OP_LABEL[c.op].toLowerCase()}`).join(', ')})` : ''}`);
  const offended = served.filter((c) => c.offended);
  if (offended.length) out.push(`Клиент обижен (грубый ответ или ложная тревога): ${offended.map((c) => `д${c.day} ${OP_LABEL[c.op].toLowerCase()}`).join(', ')}`);
  const hidden = served.flatMap((c) => c.hidden.map((h) => `д${c.day} ${HIDDEN_LABEL[h] ?? h}`));
  out.push(`Ошибки, о которых клиент промолчал: ${hidden.length ? hidden.join('; ') : 'нет'}`);
  const slips = served.reduce((a, c) => a + c.slips, 0);
  const hints = served.reduce((a, c) => a + c.hints, 0);
  out.push(`Предупреждения игры: ${slips} · подсказки визора при клиентах: ${hints}`);
  const refused = served.filter((c) => c.refused).length;
  if (refused) out.push(`Отказов по правилу: ${refused}`);
  if (exam.length) out.push(`Экзамен: пройдено ситуаций ${exam.length}, с ошибкой ${exam.filter((c) => c.noticed || c.offended || c.hidden.length).length}`);

  const hinted = (n?: number): string => (n ? `, подсказок визора: ${n}` : '');
  if (log.days.length || log.recon) {
    out.push('');
    out.push('По дням:');
    for (const d of log.days) {
      const cash = d.diff === 0 ? 'касса сошлась' : `${d.diff > 0 ? 'излишек' : 'недостача'} ${fmt(Math.abs(d.diff))} сум, ${d.found ? 'причина найдена' : d.rest && d.rest !== d.diff ? `найдено не всё: осталось ${fmt(Math.abs(d.rest))} сум` : 'причина не найдена'}`;
      const bought = !d.bought ? 'вечер ещё не закончен' : d.bought.length ? `покупки: ${d.bought.join(', ')}` : 'без покупок';
      out.push(`  День ${d.day} — обслужено: ${d.served}, ушли: ${d.left}, ${one(d.meanStars)}★, ${cash}, сверка ${mmss(d.reconSec)}${hinted(d.reconHints)}, ${bought}`);
    }
    if (log.recon) out.push(`  День ${log.recon.day} — сверка не закончена, прошло ${mmss(log.recon.sec)}${hinted(log.recon.hints)}`);
  }

  if (log.notes.length) {
    out.push('');
    out.push('Заметки игрока:');
    for (const n of log.notes) out.push(`  • день ${n.day}, ${n.where}: ${n.text}`);
  }

  if (log.clients.length) {
    out.push('');
    out.push('Клиенты подробно (день, талон, операция, секунды, ★, шаги):');
    for (const c of log.clients) {
      if (c.left) {
        out.push(`  д${c.day} ${c.ticket} ${OP_LABEL[c.op]} — ушёл, не дождавшись`);
        continue;
      }
      const steps = Object.entries(c.steps).map(([k, v]) => `${STEP_LABEL[k] ?? k} ${Math.round(v)}`).join(', ');
      const marks = [c.exam ? 'экзамен' : '', c.noticed ? 'клиент заметил ошибку' : '', c.offended ? 'клиент обижен' : '', c.hidden.map((h) => HIDDEN_LABEL[h] ?? h).join(', '), c.hints ? `подсказок: ${c.hints}` : '', c.refused ? 'отказ' : ''].filter(Boolean).join(', ');
      out.push(`  д${c.day} ${c.ticket} ${OP_LABEL[c.op]} ${Math.round(c.sec)} с ${c.exam ? '' : `${c.stars}★ `}[${steps}]${marks ? ` — ${marks}` : ''}`);
    }
  }
  return out.join('\n');
}
