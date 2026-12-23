import { addressFor, providerFor } from './clients';
import { dayDate, fmtDate, OP_LABEL, parseDate, USD_BUY, USD_SELL } from './calendar';
import { bundlesText, type Ledger } from './ledger';
import { addNotes, DENOMS, fmt, fmtSum, notesTotal, roundPayout, splitAmount, type Notes } from './money';
import { GREETING, sameStable } from './people';
import type { Client, ComplaintData, DepositData, ExchangeData, Face, Lang, UtilityData, WithdrawData } from './types';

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
  highlightRow?: number;
  highlightDenom?: number;
}

const LANG_NAME: Record<Lang, string> = { uz: 'узбекский', ru: 'русский', en: 'английский' };

/** One client at the window: a small state machine that turns player actions into journal lines. */
export class OpSession {
  readonly client: Client;
  private readonly ledger: Ledger;
  private readonly day: number;
  private readonly now: () => number;
  step: Step;
  feedback: Feedback[] = [];
  noticed = false;
  falseAlarm = false;
  answeredInLang = false;
  refused = false;
  visorUsed = false;
  prefMet = false;
  /** hidden mistakes that surface later: 'wrongPerson' | 'expiredServed' | 'wrongAccount' */
  hidden: string[] = [];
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

  private greetStep(): Step {
    const lang = this.client.person.lang;
    return { t: 'greet', line: GREETING[lang], lang };
  }

  private say(kind: Feedback['kind'], text: string): void {
    this.feedback.push({ kind, text });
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
        return `Поменяйте, пожалуйста, ${d.usdTotal} $ на сумы.`;
      case 'utility':
        return `Оплатить ${d.provider.toLowerCase()}, вот квитанция.`;
      case 'complaint':
        return 'Мне пришло уведомление о долге за свет! Я же платил у вас.';
    }
  }

  // ---------- greeting ----------
  greet(lang: Lang): void {
    if (this.step.t !== 'greet') return;
    this.answeredInLang = lang === this.client.person.lang;
    if (this.answeredInLang) this.say('ok', 'Клиенту приятно: ответ на его языке.');
    else this.say('info', `Клиент говорит на языке: ${LANG_NAME[this.client.person.lang]}.`);
    this.phase = 1;
    this.advance();
  }

  // ---------- flow ----------
  private advance(): void {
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
        source: d.claimed ? `Клиент: «Тут ровно ${fmtSum(d.claimed)}». Машинка: ${fmtSum(total)}` : `Машинка: ${fmtSum(total)}`,
        sourceKind: 'machine',
        unit: 'sum',
        maxLen: 10,
        info: `Карта: ${d.owner}`,
      };
    } else {
      const actual = notesTotal(this.received);
      this.ledger.record({ time: this.now(), ticket: this.client.ticket, name: this.client.person.name, kind: 'deposit', label: 'Взнос на карту', amount: this.entered, actual, replay: `машинка ${fmt(actual)} · поле ${fmt(this.entered)}` });
      if (this.entered < actual) {
        this.noticed = true;
        this.say('bad', `Клиент смотрит в телефон: «Пришло ${fmtSum(this.entered)}, а я дал ${fmtSum(actual)}!» Исправляем на месте.`);
        // correction on the spot: the line is fixed
        const last = this.ledger.lines[this.ledger.lines.length - 1];
        if (last) last.amount = actual;
      } else if (this.entered > actual) {
        this.say('info', 'Клиент доволен и уходит.');
      }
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
    if (brought) this.say('info', `В ящике мало купюр: Мавлюда-опа принесла из хранилища ${bundlesText(brought)}.`);
  }

  private flowExchange(d: ExchangeData): void {
    if (this.phase === 1) {
      this.step = { t: 'countIn', title: 'Пересчитай доллары машинкой', notes: d.usd, pocket: null, usd: true, resolved: true };
    } else if (this.phase === 2) {
      this.step = {
        t: 'choose',
        title: 'Какой курс?',
        prompt: `Клиент сдаёт ${d.usdTotal} $ и хочет сумы.`,
        options: [
          { label: `Покупка ${fmt(USD_BUY)}`, sub: 'банк покупает доллары' },
          { label: `Продажа ${fmt(USD_SELL)}`, sub: 'банк продаёт доллары' },
        ],
      };
    } else if (this.phase === 3) {
      const rate = this.chosenRate;
      this.step = {
        t: 'enter',
        title: 'Введи сумму в долларах',
        source: `Машинка: ${d.usdTotal} $`,
        sourceKind: 'machine',
        unit: 'usd',
        maxLen: 5,
        info: `Курс: ${fmt(rate)}`,
        preview: (v) => (v ? `${v} × ${fmt(rate)} = ${fmtSum(Number(v) * rate)} → выдать ${fmtSum(roundPayout(Number(v) * rate))}` : ''),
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
      this.step = { t: 'enter', title: 'Набери лицевой счёт с квитанции', source: `Квитанция: лицевой счёт ${d.account.slice(0, 2)} ${d.account.slice(2, 5)} ${d.account.slice(5)}`, sourceKind: 'receipt', unit: 'digits', maxLen: 8 };
    } else if (this.phase === 2) {
      const typed = this.accountText;
      const sysAddr = typed.length === 8 ? addressFor(typed) : 'счёт не найден';
      const prov = providerFor(typed) ?? 'неизвестный код';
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
      this.ledger.record({ time: this.now(), ticket: this.client.ticket, name: this.client.person.name, kind: 'utility', label: `${d.provider}, л/с ${this.accountText}`, amount: this.entered, actual: Math.min(actual, this.entered), replay: `квитанция ${d.account} · набрано ${this.accountText}` });
      // client paid more than entered: the change goes back, the drawer balance stays right
      if (actual > this.entered) this.ledger.take(actual - this.entered, this.now());
      if (this.accountText !== d.account) this.hidden.push('wrongAccount');
      this.finish();
    }
  }

  private flowComplaint(d: ComplaintData): void {
    if (this.phase === 1) {
      this.step = { t: 'talk', line: '«Мне пришло уведомление о долге за свет! Я же платил у вас!»', options: ['Давайте найду ваш платёж в журнале.', 'Это не к нам, звоните поставщику.', 'Тогда оплатите ещё раз.'] };
    } else if (this.phase === 2) {
      this.step = {
        t: 'check',
        title: 'Сверь строку журнала с квитанцией клиента',
        rows: [
          { kind: 'account', label: 'Лицевой счёт', left: d.refAccount, right: d.typedAccount, mismatch: true },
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
      { kind: 'name', label: 'ФИО', left: d.doc.name, right: d.record.name, mismatch: d.doc.name !== d.record.name },
      { kind: 'expiry', label: 'Действует до', left: d.doc.expires, right: `сегодня ${fmtDate(dayDate(this.day))}`, mismatch: expired },
    ];
  }

  private refusalOptions(d: WithdrawData): string[] {
    if (d.trap === 'expired') return ['Документ истёк — приходите с действующим, деньги в сохранности.', 'Ладно, выдам в виде исключения.', 'Не положено, следующий!'];
    if (d.trap === 'face') return ['Документ не ваш. Владелец счёта может прийти сам или оформить доверенность.', 'Ладно, вы очень похожи.', 'Я вызываю охрану!'];
    return ['ФИО в документе не совпадает со счётом. Владелец может прийти сам.', 'Одна буква — не страшно, выдам.', 'Уходите!'];
  }

  // ---------- actions ----------
  /** Machine count: resolve the odd note in the pocket. */
  resolvePocket(action: 'return' | 'add'): void {
    const s = this.step;
    if (s.t !== 'countIn' || s.pocket === null || s.resolved) return;
    if (action === 'return') this.say('ok', 'Клиент: «Ой, это на маршрутку отложил, спасибо!»');
    else {
      this.noticed = true;
      this.say('bad', 'Клиент: «Эту не надо было, это на маршрутку!» Возвращаем.');
    }
    s.resolved = true;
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
      parts.push(`${c} × ${s.usd ? `${dn} $` : fmt(dn)}`);
    }
    const total = Object.entries(s.notes).reduce((a, [k, c]) => (Number(k) === s.pocket ? a : a + Number(k) * (c ?? 0)), 0);
    return `${parts.join(' + ')} = ${s.usd ? `${total} $` : fmt(total)}`;
  }

  enter(value: string): void {
    const s = this.step;
    if (s.t !== 'enter') return;
    const v = value.replace(/\D/g, '');
    if (!v) return;
    if (s.unit === 'sum' && (Number(v) === 0 || Number(v) % 1000 !== 0)) {
      // "650" instead of "650 000": the smallest note is 1 000, such a sum cannot be paid or taken
      this.say('warn', 'Система: мельче 1 000 купюр нет. Проверь, все ли нули на месте.');
      return;
    }
    this.entered = Number(v);
    const d = this.client.data;
    if (d.kind === 'utility' && this.phase === 1) this.accountText = v;
    if (d.kind === 'withdraw') {
      if (this.entered > d.balance) {
        this.say('warn', 'Система: сумма больше остатка. Проверь ввод.');
        return;
      }
    }
    if (d.kind === 'exchange') {
      if (this.entered !== d.usdTotal) {
        this.noticed = true;
        this.say('bad', `Клиент: «Я дал ${d.usdTotal} $, а не ${this.entered}!» Исправляем.`);
        this.entered = d.usdTotal;
      }
    }
    if (d.kind === 'utility' && this.phase === 3) {
      if (this.entered !== d.amount) {
        this.noticed = true;
        this.say('bad', `Клиент: «В квитанции ${fmtSum(d.amount)}!» Исправляем.`);
        this.entered = d.amount;
      }
    }
    this.phase++;
    this.advance();
  }

  /** null = "Всё совпадает"; otherwise index of the flagged row. */
  check(flag: number | null): void {
    const s = this.step;
    if (s.t !== 'check') return;
    const bad = s.rows.findIndex((r) => r.mismatch);
    const d = this.client.data;
    if (d.kind === 'withdraw') {
      if (flag === null) {
        if (bad >= 0) {
          if (d.trap === 'expired') this.hidden.push('expiredServed');
          else this.hidden.push('wrongPerson');
        }
        this.phase = 2;
      } else if (s.rows[flag]?.mismatch) {
        this.say('ok', 'Верно: здесь несовпадение.');
        this.phase = 10;
      } else {
        this.falseAlarm = true;
        this.noticed = true;
        this.say('bad', 'Клиент обижен: «Всё же совпадает!» Ложная тревога.');
        this.phase = 2;
      }
    } else if (d.kind === 'utility') {
      if (flag === null) {
        if (bad >= 0) this.say('info', 'Платёж принят.');
        this.phase = 3;
      } else if (s.rows[flag]?.mismatch) {
        this.say('ok', 'Адрес не тот — значит, счёт набран с ошибкой. Набери ещё раз.');
        this.phase = 1;
      } else {
        this.falseAlarm = true;
        this.noticed = true;
        this.say('bad', 'Клиент: «Адрес же мой!» Ложная тревога.');
        this.phase = 3;
      }
    } else if (d.kind === 'complaint') {
      if (flag !== null && s.rows[flag]?.mismatch) this.say('ok', 'Нашёл: в журнале набрана другая цифра лицевого счёта.');
      else {
        this.noticed = true;
        this.say('warn', 'Мавлюда-опа подсказывает: сравни лицевой счёт.');
      }
      this.phase = 3;
    }
    this.advance();
  }

  choose(i: number): void {
    const s = this.step;
    if (s.t !== 'choose') return;
    this.chosenRate = i === 0 ? USD_BUY : USD_SELL;
    if (i !== 0) this.say('info', 'Курс выбран.');
    this.phase = 3;
    this.advance();
  }

  /** Payout step: go back and retype the sum (a typo noticed before the money is handed over). */
  retypeSum(): void {
    if (this.step.t !== 'payout' || this.client.data.kind !== 'withdraw') return;
    this.phase = 2;
    this.advance();
  }

  payout(tray: Notes): void {
    const s = this.step;
    if (s.t !== 'payout') return;
    const d = this.client.data;
    if (d.kind !== 'withdraw' && d.kind !== 'exchange') return;
    const total = notesTotal(tray);
    // the client expects what they asked for (exchange: what the board's buy rate gives)
    const expected = d.kind === 'withdraw' ? d.amount : roundPayout(d.usdTotal * USD_BUY);
    let given = tray;
    let paid = total;
    this.ledger.pay(tray);
    const settle = (): void => {
      // whatever is on the tray, the client ends up with exactly what is due
      if (total < expected) given = addNotes(tray, this.ledger.take(expected - total, this.now()));
      else if (total > expected) this.ledger.receive(splitAmount(total - expected, DENOMS) ?? {});
      paid = expected;
    };
    if (d.kind === 'withdraw' && this.entered !== d.amount) {
      // a wrong sum in the field: the client sees it on the slip, so both the record and the money are corrected
      this.noticed = true;
      this.say('bad', `Клиент: «Я просил ${fmtSum(d.amount)}, а в чеке ${fmtSum(this.entered)}!» Исправляем и запись, и выдачу.`);
      this.entered = d.amount;
      settle();
    } else if (total < expected) {
      this.noticed = true;
      this.say('bad', `Клиент пересчитал: «Тут ${fmtSum(total)}, а должно быть ${fmtSum(expected)}». Доплачиваем.`);
      settle();
    } else if (total > expected) {
      if (this.client.strict) {
        this.noticed = true;
        this.say('warn', 'Клиент честно возвращает лишнее: «Вы мне больше дали».');
        settle();
      } else {
        this.say('info', 'Клиент забирает деньги и уходит.');
      }
    }
    if (d.kind === 'withdraw') {
      if (d.pref === 'large') this.prefMet = (given[200000] ?? 0) * 200000 >= paid * 0.6;
      if (d.pref === 'small') this.prefMet = (given[5000] ?? 0) >= 2;
      if (d.pref !== 'none') this.say(this.prefMet ? 'ok' : 'info', this.prefMet ? 'Клиенту понравилось, как собрана выдача.' : 'Просьбу о купюрах не учли.');
      this.ledger.record({ time: this.now(), ticket: this.client.ticket, name: this.client.person.name, kind: 'withdraw', label: 'Выдача со счёта', amount: -this.entered, actual: -paid, replay: `поднос ${fmt(paid)} · поле ${fmt(this.entered)}` });
    } else {
      const right = roundPayout(this.entered * USD_BUY);
      this.ledger.record({ time: this.now(), ticket: this.client.ticket, name: this.client.person.name, kind: 'exchange', label: `Покупка ${this.entered} $`, amount: -right, actual: -paid, replay: `выдано ${fmt(paid)} · по курсу покупки ${fmt(right)}`, usd: this.entered, rateUsed: this.chosenRate, rateRight: USD_BUY });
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
        this.say('ok', 'Клиент вздыхает, но понимает: «Хорошо, приду с правильным документом».');
        this.refused = true;
        this.finish();
      } else if (i === 1) {
        this.say('bad', 'Правило нарушено. Мавлюда-опа качает головой.');
        this.hidden.push(d.trap === 'expired' ? 'expiredServed' : 'wrongPerson');
        this.phase = 2;
        this.advance();
      } else {
        this.noticed = true;
        this.refused = true;
        this.say('warn', 'Отказ верный, но грубый. Клиент уходит обиженным.');
        this.finish();
      }
      return;
    }
    if (d.kind === 'complaint') {
      if (this.phase === 1) {
        if (i !== 0) {
          this.noticed = true;
          this.say('bad', 'Клиент злится: «Я платил именно здесь!» Всё равно ищем в журнале.');
        }
        this.phase = 2;
      } else {
        if (i === 0) this.say('ok', 'Клиент успокаивается: «Спасибо, что разобрались».');
        else {
          this.noticed = true;
          this.say('bad', 'Клиент уходит недовольным.');
        }
        this.phase = 4;
      }
      this.advance();
    }
  }

  private finish(): void {
    this.step = { t: 'done' };
  }

  // ---------- visor ----------
  hint(): Hint | null {
    const s = this.step;
    const d = this.client.data;
    switch (s.t) {
      case 'greet':
        return { cost: 15, text: `Клиенту удобнее говорить: ${LANG_NAME[s.lang]}.` };
      case 'countIn':
        return s.pocket !== null && !s.resolved ? { cost: 15, text: 'Проблема — в кармане машинки.' } : { cost: 15, text: 'Стопка чистая.' };
      case 'enter':
        if (d.kind === 'deposit') return { cost: 10, text: 'Источник — табло машинки.', ghost: String(notesTotal(this.received)) };
        if (d.kind === 'withdraw') return { cost: 10, text: 'Источник — слова клиента.', ghost: String(d.amount) };
        if (d.kind === 'exchange') return { cost: 10, text: 'Источник — табло машинки.', ghost: String(d.usdTotal) };
        if (d.kind === 'utility') return { cost: 10, text: 'Источник — квитанция.', ghost: this.phase === 1 ? d.account : String(d.amount) };
        return null;
      case 'check': {
        const n = s.rows.filter((r) => r.mismatch).length;
        return { cost: 15, text: `Несовпадений: ${n}.` };
      }
      case 'choose':
        return { cost: 20, text: 'Клиент сдаёт доллары — значит, банк их покупает.' };
      case 'payout':
        return { cost: 15, text: 'Итог подноса должен совпасть с полем ввода до сума.' };
      case 'talk':
        return { cost: 15, text: d.kind === 'complaint' ? 'Человек хочет, чтобы его услышали и назвали срок.' : 'Человек хочет понять, что его деньги в сохранности.' };
      default:
        return null;
    }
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
