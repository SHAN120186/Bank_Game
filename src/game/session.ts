import { addressFor, providerFor } from './clients';
import { dayDate, fmtDate, OP_LABEL, parseDate, USD_BUY, USD_SELL } from './calendar';
import { bundlesText, type Ledger } from './ledger';
import { addNotes, DENOMS, fmt, fmtSum, notesTotal, roundPayout, splitAmount, type Notes } from './money';
import { GREETING, sameStable } from './people';
import type { Client, ComplaintData, DepositData, ExchangeData, Face, Hidden, Lang, UtilityData, WithdrawData } from './types';

export type CheckRowKind = 'photo' | 'name' | 'expiry' | 'address' | 'provider' | 'account' | 'owner';

export interface CheckRow {
  kind: CheckRowKind;
  label: string;
  left: string; // what the client brought (document / receipt)
  right: string; // what the system shows
  leftFace?: Face;
  rightFace?: Face;
  liveFace?: Face;
  mismatch: boolean;
}

export type Step =
  | { t: 'greet'; line: string; lang: Lang }
  | { t: 'countIn'; title: string; notes: Notes; pocket: number | null; usd: boolean; resolved: boolean }
  | { t: 'enter'; title: string; source: string; sourceKind: 'speech' | 'receipt' | 'machine'; unit: 'sum' | 'usd' | 'digits'; maxLen: number; info?: string; preview?: (v: string) => string }
  | { t: 'check'; title: string; rows: CheckRow[] }
  | { t: 'choose'; title: string; prompt: string; options: { label: string; sub: string }[] }
  | { t: 'payout'; title: string; target: number }
  | { t: 'talk'; line: string; options: string[] }
  | { t: 'done' };

export interface Feedback {
  kind: 'ok' | 'warn' | 'bad' | 'info';
  text: string;
}

export interface Hint {
  cost: number;
  text: string;
  ghost?: string;
}

const SPEAKS: Record<Lang, string> = { uz: 'по-узбекски', ru: 'по-русски', en: 'по-английски' };
/** what the client says for the service on the receipt: «оплатить воду» */
const PAY_FOR: Record<string, string> = { Электроэнергия: 'свет', Газ: 'газ', Вода: 'воду' };

/** The player doubts a row that is in order: what the client says about it. */
function falseAlarm(row: CheckRow): string {
  if (row.kind === 'photo') return 'Клиент обижен: «Но это же я!» Причёска, платок и очки — не повод для отказа.';
  if (row.kind === 'expiry') return `Клиент обижен: «Документ действует до ${row.left}, срок не вышел!» Ложная тревога.`;
  return 'Клиент обижен: «Но ведь всё совпадает!» Ложная тревога.';
}
/** The doubt was right: what exactly is wrong with the document. */
const RIGHT_DOUBT: Partial<Record<CheckRowKind, string>> = {
  photo: 'Верно: это разные люди.',
  name: 'Верно: имена не совпадают.',
  expiry: 'Верно: срок документа вышел.',
};

/** "30393004" -> "30 393 004", in one piece: the way it is printed on the receipt */
function fmtAccount(a: string): string {
  return `${a.slice(0, 2)}\u00a0${a.slice(2, 5)}\u00a0${a.slice(5)}`;
}

/** One client at the window: a small state machine that turns player actions into journal lines. */
export class OpSession {
  readonly client: Client;
  /** the drawer this client is served from (every exam client gets a training one) */
  readonly ledger: Ledger;
  readonly day: number;
  private readonly now: () => number;
  step: Step;
  /** grows when the step must be drawn anew; a refused input does not touch it, so the typed digits stay */
  rev = 0;
  feedback: Feedback[] = [];
  /** why the client is unhappy: repeated on the result card, where nobody hurries the reader */
  why: string[] = [];
  /** the client saw a wrong sum or a wrong note, and it was put right at the window */
  noticed = false;
  /** hurt by a rude answer or a false alarm */
  offended = false;
  answeredInLang = false;
  refused = false;
  visorUsed = false;
  /** the step whose visor hint is already paid for */
  hintRev = -1;
  prefMet = false;
  /** mistakes nobody mentions at the window */
  hidden: Hidden[] = [];
  private phase = 0;
  private entered = 0;
  private accountText = '';
  private chosenRate = 0;
  private received: Notes = {};

  constructor(client: Client, ledger: Ledger, day: number, now: () => number) {
    this.client = client;
    this.ledger = ledger;
    this.day = day;
    this.now = now;
    this.step = this.greetStep();
  }

  get done(): boolean {
    return this.step.t === 'done';
  }

  /** No mistake of any kind, noticed or not: this is what the exam asks for. */
  get flawless(): boolean {
    return !this.noticed && !this.offended && !this.hidden.length;
  }

  /** The account typed for a utility payment. */
  get typedAccount(): string {
    return this.accountText;
  }

  private greetStep(): Step {
    const lang = this.client.person.lang;
    return { t: 'greet', line: GREETING[lang], lang };
  }

  private say(kind: Feedback['kind'], text: string): void {
    this.feedback.push({ kind, text });
  }

  /** The client noticed a mistake and it is put right at once. */
  private slip(text: string, kind: Feedback['kind'] = 'bad'): void {
    this.noticed = true;
    this.why.push(text);
    this.say(kind, text);
  }

  private offend(text: string, kind: Feedback['kind'] = 'bad'): void {
    this.offended = true;
    this.why.push(text);
    this.say(kind, text);
  }

  /** Text the client says about what they need (shown under the greeting). */
  request(): string {
    const d = this.client.data;
    switch (d.kind) {
      case 'deposit':
        return d.claimed ? `Положите на карту, пожалуйста. Тут ровно ${fmtSum(d.claimed)}.` : 'Положите на карту, пожалуйста.';
      case 'withdraw': {
        const pref = d.pref === 'large' ? ' Крупными, если можно.' : d.pref === 'small' ? ' И дайте немного пятитысячных — на маршрутку.' : '';
        return `Хочу снять ${fmtSum(d.amount)}.${pref}`;
      }
      case 'exchange':
        return `Поменяйте, пожалуйста, ${d.usdTotal}\u00a0$ на сумы.`;
      case 'utility':
        return `Хочу оплатить ${PAY_FOR[d.provider] ?? 'услуги'}, вот квитанция.`;
      case 'complaint':
        return `Мне пришло уведомление о долге за ${PAY_FOR[providerFor(d.refAccount) ?? ''] ?? 'услуги'}! А оплата была у вас.`;
    }
  }

  // ---------- greeting ----------
  greet(lang: Lang): void {
    if (this.step.t !== 'greet') return;
    this.answeredInLang = lang === this.client.person.lang;
    if (this.answeredInLang) this.say('ok', 'Клиенту приятно: ответ на его языке.');
    else this.say('info', `Клиент говорит ${SPEAKS[this.client.person.lang]}.`);
    this.phase = 1;
    this.advance();
  }

  // ---------- flow ----------
  private advance(): void {
    this.rev++;
    const d = this.client.data;
    switch (d.kind) {
      case 'deposit':
        return this.flowDeposit(d);
      case 'withdraw':
        return this.flowWithdraw(d);
      case 'exchange':
        return this.flowExchange(d);
      case 'utility':
        return this.flowUtility(d);
      case 'complaint':
        return this.flowComplaint(d);
    }
  }

  private flowDeposit(d: DepositData): void {
    if (this.phase === 1) {
      this.step = { t: 'countIn', title: 'Пересчитай взнос машинкой', notes: d.stack, pocket: d.mixedNote, usd: false, resolved: d.mixedNote === null };
    } else if (this.phase === 2) {
      const total = notesTotal(this.received);
      this.step = {
        t: 'enter',
        title: 'Введи сумму взноса',
        source: `Машинка: ${fmtSum(total)}`, // the client's own sum stands in the bubble above
        sourceKind: 'machine',
        unit: 'sum',
        maxLen: 10,
        info: `Карта: ${d.owner}`,
      };
    } else {
      const actual = notesTotal(this.received);
      let replay = `Машинка насчитала ${fmt(actual)}, записано ${fmt(this.entered)}.`;
      if (this.entered < actual) {
        this.slip(`Клиент смотрит в телефон: «Пришло ${fmtSum(this.entered)}, а в машинке было ${fmtSum(actual)}!» Исправляем на месте.`);
        replay = `Машинка насчитала ${fmt(actual)}. Сначала записали ${fmt(this.entered)}, исправили при клиенте.`;
      } else if (this.entered > actual) this.hidden.push('overTyped'); // nobody complains about extra money on the card
      else if (d.claimed) this.say('ok', `Клиент: «Правда ${fmtSum(actual)}? Значит, дома сосчитали неверно».`);
      this.ledger.record({ time: this.now(), ticket: this.client.ticket, name: this.client.person.name, kind: 'deposit', label: 'Взнос на карту', amount: Math.max(this.entered, actual), actual, replay });
      this.finish();
    }
  }

  private flowWithdraw(d: WithdrawData): void {
    if (this.phase === 1) {
      this.step = { t: 'check', title: 'Проверь документ', rows: this.idRows(d) };
    } else if (this.phase === 2) {
      this.step = { t: 'enter', title: 'Введи сумму выдачи', source: `Клиент: «Хочу снять ${fmtSum(d.amount)}»`, sourceKind: 'speech', unit: 'sum', maxLen: 10, info: `Остаток на счёте: ${fmtSum(d.balance)}` };
    } else if (this.phase === 3) {
      this.askVault(this.entered);
      this.step = { t: 'payout', title: 'Выдай деньги', target: this.entered };
    } else if (this.phase === 10) {
      // refusal talk
      this.step = { t: 'talk', line: d.trap === 'expired' ? '«Как это — не выдадите? Это же мои деньги!»' : '«Что-то не так?»', options: this.refusalOptions(d) };
    } else {
      this.finish();
    }
  }

  /** The drawer must always be able to pay: the vault helps before the tray opens. */
  private askVault(amount: number): void {
    const brought = this.ledger.topUp(amount, this.now());
    if (brought) this.say('info', `В ящике мало купюр: Мавлюда\u2011опа принесла из хранилища ${bundlesText(brought)}.`);
  }

  private flowExchange(d: ExchangeData): void {
    if (this.phase === 1) {
      this.step = { t: 'countIn', title: 'Пересчитай доллары машинкой', notes: d.usd, pocket: null, usd: true, resolved: true };
    } else if (this.phase === 2) {
      this.step = {
        t: 'choose',
        title: 'Какой курс?',
        prompt: `Клиент сдаёт ${d.usdTotal}\u00a0$ и хочет сумы.`,
        options: [
          { label: `Покупка\n${fmt(USD_BUY)}`, sub: 'банк покупает доллары' },
          { label: `Продажа\n${fmt(USD_SELL)}`, sub: 'банк продаёт доллары' },
        ],
      };
    } else if (this.phase === 3) {
      const rate = this.chosenRate;
      this.step = {
        t: 'enter',
        title: 'Введи сумму в долларах',
        source: `Машинка: ${d.usdTotal}\u00a0$`,
        sourceKind: 'machine',
        unit: 'usd',
        maxLen: 5,
        info: `Курс: ${fmt(rate)}`,
        preview: (v) => {
          const sum = Number(v) * rate;
          const pay = roundPayout(sum);
          return v ? `${v}\u00a0$ = ${fmtSum(sum)}${pay === sum ? '' : `, выдать ${fmtSum(pay)}`}` : '';
        },
      };
    } else if (this.phase === 4) {
      const target = roundPayout(this.entered * this.chosenRate);
      this.askVault(target);
      this.step = { t: 'payout', title: 'Выдай сумы', target };
    } else {
      this.finish();
    }
  }

  private flowUtility(d: UtilityData): void {
    if (this.phase === 1) {
      this.step = { t: 'enter', title: 'Набери лицевой счёт с квитанции', source: `Квитанция: лицевой счёт ${fmtAccount(d.account)}`, sourceKind: 'receipt', unit: 'digits', maxLen: 8 };
    } else if (this.phase === 2) {
      const sysAddr = addressFor(this.accountText);
      const prov = providerFor(this.accountText) ?? 'неизвестная услуга';
      this.step = {
        t: 'check',
        title: 'Сверь адрес с квитанцией',
        rows: [
          { kind: 'provider', label: 'Услуга', left: d.provider, right: prov, mismatch: prov !== d.provider },
          { kind: 'address', label: 'Адрес', left: d.address, right: sysAddr, mismatch: sysAddr !== d.address },
        ],
      };
    } else if (this.phase === 3) {
      this.step = { t: 'enter', title: 'Введи сумму платежа', source: `Квитанция: к оплате ${fmtSum(d.amount)}`, sourceKind: 'receipt', unit: 'sum', maxLen: 9 };
    } else if (this.phase === 4) {
      this.step = { t: 'countIn', title: 'Прими наличные', notes: d.cash, pocket: null, usd: false, resolved: true };
    } else {
      const actual = notesTotal(this.received);
      // the system takes exactly the entered amount; change goes back to the client
      this.ledger.record({ time: this.now(), ticket: this.client.ticket, name: this.client.person.name, kind: 'utility', label: `${d.provider}, счёт ${fmtAccount(this.accountText)}`, amount: this.entered, actual: Math.min(actual, this.entered), replay: `В квитанции ${fmt(d.amount)}, приняли ${fmt(Math.min(actual, this.entered))}.` });
      // client paid more than entered: the change goes back, the drawer balance stays right
      if (actual > this.entered) this.ledger.take(actual - this.entered, this.now());
      if (this.accountText !== d.account) this.hidden.push('wrongAccount');
      this.finish();
    }
  }

  private flowComplaint(d: ComplaintData): void {
    if (this.phase === 1) {
      this.step = { t: 'talk', line: '«Почему у меня долг?»', options: ['Давайте найду ваш платёж в журнале.', 'Это не к нам, звоните поставщику.', 'Тогда оплатите ещё раз.'] };
    } else if (this.phase === 2) {
      this.step = {
        t: 'check',
        title: 'Сверь строку журнала с квитанцией клиента',
        rows: [
          { kind: 'account', label: 'Лицевой счёт', left: fmtAccount(d.refAccount), right: fmtAccount(d.typedAccount), mismatch: true },
          { kind: 'address', label: 'Сумма', left: fmtSum(d.amount), right: fmtSum(d.amount), mismatch: false },
        ],
      };
    } else if (this.phase === 3) {
      this.step = { t: 'talk', line: '«И что теперь?»', options: ['Перенесём платёж на ваш счёт сегодня, долг снимут к вечеру.', 'Пишите заявление, ответ в течение месяца.', 'Это ошибка системы, я ни при чём.'] };
    } else {
      this.finish();
    }
  }

  private idRows(d: WithdrawData): CheckRow[] {
    const today = parseDate(fmtDate(dayDate(this.day)));
    const expired = parseDate(d.doc.expires) < today;
    return [
      {
        kind: 'photo',
        label: 'Фото и лицо',
        left: 'фото в документе',
        right: 'клиент у окна',
        leftFace: d.doc.face,
        rightFace: this.client.person.face,
        mismatch: !sameStable(d.doc.face, this.client.person.face),
      },
      { kind: 'name', label: 'Имя', left: d.doc.name, right: d.record.name, mismatch: d.doc.name !== d.record.name },
      { kind: 'expiry', label: 'Действует до', left: d.doc.expires, right: `сегодня ${fmtDate(dayDate(this.day))}`, mismatch: expired },
    ];
  }

  private refusalOptions(d: WithdrawData): string[] {
    if (d.trap === 'expired') return ['Срок документа истёк. Приходите с действующим — деньги в сохранности.', 'Ладно, выдам в виде исключения.', 'Не положено, следующий!'];
    if (d.trap === 'face') return ['Документ не ваш. Владелец счёта может прийти сам или оформить доверенность.', 'Ладно, вы очень похожи.', 'Я вызываю охрану!'];
    return ['Имя в документе не то, что у владельца счёта. Владелец может прийти сам.', 'Почти совпадает — не страшно, выдам.', 'Уходите!'];
  }

  // ---------- actions ----------
  /** Machine count: resolve the odd note in the pocket. */
  resolvePocket(action: 'return' | 'add'): void {
    const s = this.step;
    if (s.t !== 'countIn' || s.pocket === null || s.resolved) return;
    if (action === 'return') this.say('ok', 'Клиент: «Ой, это мне на маршрутку, спасибо!»');
    else {
      this.slip('Клиент: «Эту не надо, она мне на маршрутку!» Возвращаем.');
    }
    s.resolved = true;
    this.rev++;
  }

  /** Accept the counted notes into the drawer. */
  acceptCount(): void {
    const s = this.step;
    if (s.t !== 'countIn' || !s.resolved) return;
    const notes: Notes = { ...s.notes };
    if (s.pocket !== null) delete notes[s.pocket];
    if (s.usd) this.ledger.receiveUsd(notes);
    else {
      this.ledger.receive(notes);
      this.received = notes;
    }
    this.phase++;
    this.advance();
  }

  /** Machine reading shown to the player. */
  machineReading(): string {
    const s = this.step;
    if (s.t !== 'countIn') return '';
    const parts: string[] = [];
    for (const [k, c] of Object.entries(s.notes)) {
      const dn = Number(k);
      if (dn === s.pocket) continue;
      parts.push(`${c} × ${s.usd ? `${dn}\u00a0$` : fmt(dn)}`);
    }
    const total = Object.entries(s.notes).reduce((a, [k, c]) => (Number(k) === s.pocket ? a : a + Number(k) * (c ?? 0)), 0);
    return `${parts.join(' + ')} = ${s.usd ? `${total}\u00a0$` : fmt(total)}`;
  }

  /** What the system refuses at once stays on the screen with its digits: the player corrects it. */
  enter(value: string): void {
    const s = this.step;
    if (s.t !== 'enter') return;
    const v = value.replace(/\D/g, '');
    if (!v) return;
    const d = this.client.data;
    if (s.unit === 'sum' && (Number(v) === 0 || Number(v) % 1000 !== 0)) {
      // "650" instead of "650 000": the smallest note is 1 000, such a sum cannot be paid or taken
      this.say('warn', `Система: купюр мельче ${fmtSum(1000)} нет. Проверь, все ли нули на месте.`);
      return;
    }
    if (s.unit === 'digits' && v.length !== s.maxLen) {
      this.say('warn', `Система: в лицевом счёте ${s.maxLen} цифр. Проверь ввод.`);
      return;
    }
    if (d.kind === 'withdraw' && Number(v) > d.balance) {
      this.say('warn', 'Система: на счёте столько нет. Проверь, нет ли лишнего нуля.');
      return;
    }
    this.entered = Number(v);
    if (d.kind === 'utility' && this.phase === 1) this.accountText = v;
    if (d.kind === 'exchange') {
      if (this.entered !== d.usdTotal) {
        this.slip(`Клиент: «Там было ${d.usdTotal}\u00a0$, а не ${fmt(this.entered)}!» Исправляем.`);
        this.entered = d.usdTotal;
      }
    }
    if (d.kind === 'utility' && this.phase === 3) {
      if (this.entered !== d.amount) {
        this.slip(`Клиент: «В квитанции ${fmtSum(d.amount)}!» Исправляем.`);
        this.entered = d.amount;
      }
    }
    this.phase++;
    this.advance();
  }

  /** null = "Всё в порядке"; otherwise index of the flagged row. */
  check(flag: number | null): void {
    const s = this.step;
    if (s.t !== 'check') return;
    const d = this.client.data;
    const trap = s.rows.some((r) => r.mismatch);
    const row = flag === null ? null : s.rows[flag];
    if (d.kind === 'complaint') {
      if (!row?.mismatch) {
        this.say('warn', 'Мавлюда\u2011опа подсказывает: сравни лицевой счёт.');
        return;
      }
      this.say('ok', 'Верно: в журнале другой лицевой счёт.');
      this.phase = 3;
      return this.advance();
    }
    if (row && !row.mismatch) {
      if (trap) {
        // right to doubt, wrong row: the player looks again
        this.say('warn', 'Эта строка в порядке. Проверь остальные.');
        return;
      }
      this.offend(falseAlarm(row));
    } else if (row) {
      this.say('ok', d.kind === 'utility' ? 'Не сходится — значит, лицевой счёт набран с ошибкой. Набери его ещё раз.' : (RIGHT_DOUBT[row.kind] ?? 'Верно: здесь что-то не так.'));
      this.phase = d.kind === 'utility' ? 1 : 10;
      return this.advance();
    } else if (trap && d.kind === 'withdraw') this.hidden.push(d.trap === 'expired' ? 'expiredServed' : 'wrongPerson');
    this.phase = d.kind === 'utility' ? 3 : 2;
    this.advance();
  }

  choose(i: number): void {
    const s = this.step;
    if (s.t !== 'choose') return;
    this.chosenRate = i === 0 ? USD_BUY : USD_SELL;
    this.phase = 3;
    this.advance();
  }

  /** Payout step: go back and retype the sum (a typo noticed before the money is handed over). */
  retypeSum(): void {
    if (this.step.t !== 'payout' || this.client.data.kind !== 'withdraw') return;
    this.phase = 2;
    this.advance();
  }

  /** Exchange: choose the rate again, for as long as the money is still in the drawer. */
  rechooseRate(): void {
    if (!this.rateChosen) return;
    this.phase = 2;
    this.advance();
  }

  get rateChosen(): boolean {
    return this.client.data.kind === 'exchange' && (this.step.t === 'enter' || this.step.t === 'payout');
  }

  payout(tray: Notes): void {
    const s = this.step;
    if (s.t !== 'payout') return;
    const d = this.client.data;
    if (d.kind !== 'withdraw' && d.kind !== 'exchange') return;
    const total = notesTotal(tray);
    // the client expects what they asked for (exchange: what the board's buy rate gives)
    const expected = d.kind === 'withdraw' ? d.amount : roundPayout(d.usdTotal * USD_BUY);
    const wrongRate = d.kind === 'exchange' && this.chosenRate !== USD_BUY;
    let given = tray;
    let paid = total;
    let replay = '';
    this.ledger.pay(tray);
    const settle = (): void => {
      // whatever is on the tray, the client ends up with exactly what is due
      if (total < expected) given = addNotes(tray, this.ledger.take(expected - total, this.now()));
      else if (total > expected) this.ledger.receive(splitAmount(total - expected, DENOMS) ?? {});
      paid = expected;
    };
    if (d.kind === 'withdraw' && this.entered !== d.amount) {
      // a wrong sum in the field: the client sees it on the slip, so both the record and the money are corrected
      this.slip(`Клиент: «Мне нужно ${fmtSum(d.amount)}, а в чеке ${fmtSum(this.entered)}!» Исправляем и запись, и выдачу.`);
      replay = `Сначала набрали ${fmt(this.entered)}, исправили при клиенте. Выдали ${fmt(expected)}.`;
      this.entered = d.amount;
      settle();
    } else if (total < expected) {
      this.slip(`Клиент пересчитал: «Тут ${fmtSum(total)}, а должно быть ${fmtSum(expected)}». Доплачиваем.`);
      replay = `Сначала положили ${fmt(total)}, доплатили при клиенте. Выдали ${fmt(expected)}.`;
      settle();
    } else if (total > expected) {
      if (this.client.strict) {
        this.slip(wrongRate ? `Клиент смотрит на табло: «Доллары вы покупаете по ${fmt(USD_BUY)}, тут лишнее». Лишнее вернули.` : `Клиент честно возвращает лишнее: «Вы дали на ${fmtSum(total - expected)} больше».`, 'warn');
        replay = `Клиент сразу вернул лишние ${fmt(total - expected)}. Выдали ${fmt(expected)}.`;
        settle();
      } else this.hidden.push(wrongRate ? 'wrongRate' : 'overPaid'); // takes the money and says nothing
    }
    if (d.kind === 'withdraw') {
      if (d.pref === 'large') this.prefMet = (given[200000] ?? 0) * 200000 >= paid * 0.6;
      if (d.pref === 'small') this.prefMet = (given[5000] ?? 0) >= 2;
      // a mistake has just been explained: nothing may be said over it
      if (d.pref !== 'none' && !this.noticed) this.say(this.prefMet ? 'ok' : 'info', this.prefMet ? 'Клиенту нравится, как собраны купюры.' : 'Просьбу о купюрах не учли.');
      this.ledger.record({ time: this.now(), ticket: this.client.ticket, name: this.client.person.name, kind: 'withdraw', label: 'Выдача со счёта', amount: -this.entered, actual: -paid, replay: replay || `Выдали ${fmt(paid)}, записано ${fmt(this.entered)}.` });
    } else {
      const exact = this.entered * USD_BUY;
      const right = roundPayout(exact);
      const due = `${this.entered}\u00a0$ по курсу ${fmt(USD_BUY)} — это ${fmt(exact)}${right === exact ? '' : `, с округлением ${fmt(right)}`}`;
      this.ledger.record({ time: this.now(), ticket: this.client.ticket, name: this.client.person.name, kind: 'exchange', label: `Покупка ${this.entered}\u00a0$`, amount: -right, actual: -paid, replay: replay || `${due}. Выдали ${fmt(paid)}.`, usd: this.entered, rateUsed: this.chosenRate, rateRight: USD_BUY });
    }
    this.phase++;
    this.advance();
  }

  talk(i: number): void {
    const s = this.step;
    if (s.t !== 'talk') return;
    const d = this.client.data;
    if (d.kind === 'withdraw') {
      if (i === 0) {
        this.say('ok', d.trap === 'expired' ? 'Клиент вздыхает, но понимает: «Хорошо, приду с новым документом».' : 'Человек у окна отвечает: «Хорошо, передам владельцу».');
        this.refused = true;
        this.finish();
      } else if (i === 1) {
        this.say('bad', 'Мавлюда\u2011опа вздыхает: по правилам так нельзя.');
        this.hidden.push(d.trap === 'expired' ? 'expiredServed' : 'wrongPerson');
        this.phase = 2;
        this.advance();
      } else {
        this.refused = true;
        this.offend('Отказ верный, но грубый. Клиент уходит с обидой.', 'warn');
        this.finish();
      }
      return;
    }
    if (d.kind === 'complaint') {
      if (this.phase === 1) {
        if (i !== 0) {
          this.offend('Клиент злится: «Платёж был именно здесь!» Всё равно ищем в журнале.');
        }
        this.phase = 2;
      } else {
        if (i === 0) this.say('ok', 'Клиент успокаивается: «Спасибо, что разобрались».');
        else {
          this.offend('Клиент уходит с обидой: ответ не помог.');
        }
        this.phase = 4;
      }
      this.advance();
    }
  }

  private finish(): void {
    this.rev++;
    this.step = { t: 'done' };
  }

  // ---------- visor ----------
  hint(): Hint | null {
    const s = this.step;
    const d = this.client.data;
    switch (s.t) {
      case 'greet':
        return { cost: 15, text: `Клиенту удобнее говорить ${SPEAKS[s.lang]}.` };
      case 'countIn':
        if (s.pocket !== null && !s.resolved) return { cost: 15, text: 'В пачку попала лишняя купюра. Машинка её отложит — верни клиенту.' };
        return { cost: 15, text: d.kind === 'deposit' && d.claimed ? 'Клиент назвал больше, чем лежит в пачке. Верь машинке.' : 'В пачке всё в порядке.' };
      case 'enter':
        if (d.kind === 'deposit') return { cost: 10, text: 'Верь табло машинки.', ghost: String(notesTotal(this.received)) };
        if (d.kind === 'withdraw') return { cost: 10, text: 'Сумму назвал клиент.', ghost: String(d.amount) };
        if (d.kind === 'exchange') return this.wrongRate ?? { cost: 10, text: 'Верь табло машинки.', ghost: String(d.usdTotal) };
        if (d.kind === 'utility') return { cost: 10, text: 'Смотри в квитанцию.', ghost: this.phase === 1 ? d.account : String(d.amount) };
        return null;
      case 'check': {
        const n = s.rows.filter((r) => r.mismatch).length;
        return { cost: 15, text: n === 0 ? 'Здесь всё в порядке.' : n === 1 ? 'Одна строка не в порядке. Найди её и коснись.' : 'Обе строки не в порядке. Коснись любой.' };
      }
      case 'choose':
        return { cost: 20, text: 'Клиент сдаёт доллары — значит, банк их покупает.' };
      case 'payout': {
        if (this.wrongRate ?? this.wrongSum) return this.wrongRate ?? this.wrongSum;
        const notes = this.suggestTray(s.target);
        return notes ? { cost: 15, text: `Положи так: ${bundlesText(notes)}.` } : null;
      }
      case 'talk':
        if (d.kind === 'complaint') return { cost: 15, text: 'Человек хочет, чтобы его услышали и помогли.' };
        return { cost: 15, text: d.kind === 'withdraw' && d.trap === 'expired' ? 'Откажи вежливо: деньги целы, нужен новый документ.' : 'Откажи вежливо и скажи, кто может получить деньги.' };
      default:
        return null;
    }
  }

  /** The glasses never help to pay a wrong sum: first the rate, then the notes. */
  private get wrongRate(): Hint | null {
    return this.rateChosen && this.chosenRate !== USD_BUY ? { cost: 15, text: 'Курс не тот: клиент сдаёт доллары, нужна «Покупка». Нажми «← Курс».' } : null;
  }

  /** The same for a withdrawal typed with a slip: first the sum, then the notes. */
  private get wrongSum(): Hint | null {
    const d = this.client.data;
    return this.step.t === 'payout' && d.kind === 'withdraw' && this.entered !== d.amount ? { cost: 15, text: `Клиент просил ${fmtSum(d.amount)}, а набрано ${fmtSum(this.entered)}. Нажми «← Сумма».` } : null;
  }

  /** Notes for the tray that also suit what the client asked for. */
  private suggestTray(target: number): Notes | null {
    const d = this.client.data;
    const small: Notes = { 5000: 2 };
    if (d.kind === 'withdraw' && d.pref === 'small' && (this.ledger.drawer[5000] ?? 0) >= 2) {
      const rest = splitAmount(target - notesTotal(small), DENOMS.filter((n) => n !== 5000), this.ledger.drawer);
      if (rest) return addNotes(rest, small);
    }
    return splitAmount(target, DENOMS, this.ledger.drawer);
  }

  /** Correct answer for the current step (used by the debug autoplayer and tests). */
  solution(): { action: string; arg?: unknown } | null {
    const s = this.step;
    const d = this.client.data;
    switch (s.t) {
      case 'greet':
        return { action: 'greet', arg: s.lang };
      case 'countIn':
        return s.resolved ? { action: 'accept' } : { action: 'pocket', arg: 'return' };
      case 'enter':
        if (d.kind === 'deposit') return { action: 'enter', arg: String(notesTotal(this.received)) };
        if (d.kind === 'withdraw') return { action: 'enter', arg: String(d.amount) };
        if (d.kind === 'exchange') return { action: 'enter', arg: String(d.usdTotal) };
        if (d.kind === 'utility') return { action: 'enter', arg: this.phase === 1 ? d.account : String(d.amount) };
        return null;
      case 'check': {
        const bad = s.rows.findIndex((r) => r.mismatch);
        return { action: 'check', arg: bad >= 0 ? bad : null };
      }
      case 'choose':
        return { action: 'choose', arg: 0 };
      case 'payout':
        return { action: 'payout', arg: s.target };
      case 'talk':
        return { action: 'talk', arg: 0 };
      default:
        return null;
    }
  }

  /** Short label of this operation for the journal and UI. */
  get label(): string {
    return OP_LABEL[this.client.op];
  }
}
