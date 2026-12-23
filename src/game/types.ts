import type { Notes } from './money';

export type Lang = 'uz' | 'ru' | 'en';

/** Stable traits (cannot change between photo and life) and changeable ones. */
export interface Face {
  female: boolean;
  age: 0 | 1 | 2; // young, middle, old
  skin: number; // 0..3
  // stable
  shape: 0 | 1 | 2; // round, oval, square
  brows: 0 | 1 | 2; // thin, thick, arched
  ears: 0 | 1; // small, large
  mole: 0 | 1 | 2; // none, left cheek, right cheek
  // changeable
  hair: number; // 0..3 style
  hairColor: number; // 0..3
  beard: boolean;
  glasses: boolean;
}

export interface Person {
  name: string; // "Дилноза Рахимова"
  face: Face;
  lang: Lang;
}

export interface IdDoc {
  name: string;
  face: Face;
  expires: string; // dd.mm.yyyy
  number: string; // "AD1234567"
}

export type OpKind = 'deposit' | 'withdraw' | 'exchange' | 'utility' | 'complaint';

export interface DepositData {
  kind: 'deposit';
  stack: Notes; // what the client actually hands over (incl. a foreign note)
  mixedNote: number | null; // denomination of the odd note hidden in the stack
  claimed: number | null; // "тут ровно миллион" — what the client says
  owner: string; // owner of the target card as the system shows it
}

export interface WithdrawData {
  kind: 'withdraw';
  amount: number;
  balance: number;
  doc: IdDoc;
  record: { name: string; face: Face };
  trap: 'none' | 'expired' | 'face' | 'name';
  pref: 'none' | 'large' | 'small';
}

export interface ExchangeData {
  kind: 'exchange';
  usd: Notes;
  usdTotal: number;
}

export interface UtilityData {
  kind: 'utility';
  account: string; // 8 digits, first two = provider code
  provider: string;
  address: string;
  amount: number;
  cash: Notes;
}

export interface ComplaintData {
  kind: 'complaint';
  /** the journal line the complaint is about */
  refDay: number;
  refAccount: string;
  typedAccount: string;
  amount: number;
}

export type OpData = DepositData | WithdrawData | ExchangeData | UtilityData | ComplaintData;

export interface Client {
  id: string;
  ticket: string; // "К-007"
  person: Person;
  op: OpKind;
  data: OpData;
  /** arrival, game minutes after opening */
  arriveAt: number;
  /** patience budget in real seconds while waiting in the queue */
  patience: number;
  strict: boolean;
  priority: boolean;
  exam?: boolean;
}

export interface JournalLine {
  id: number;
  time: number; // minutes since 00:00
  ticket: string;
  name: string;
  kind: OpKind | 'vault';
  label: string;
  /** effect on the sum drawer according to the system */
  amount: number;
  /** what physically moved through the drawer (hidden until replay) */
  actual: number;
  /** what the evening replay tells about this line, money only: "Машинка насчитала 950 000, записано 1 000 000" */
  replay: string;
  usd?: number;
  rateUsed?: number;
  rateRight?: number;
  /** found in the evening: the record is corrected or the client has been called */
  fixed?: boolean;
}

/** What a cash difference looks like (rule П13). Only causes that can really happen this week. */
export type Fingerprint = 'rate' | 'zero' | 'note' | 'none';

/** Mistakes nobody mentions at the window: they surface in the evening or days later. */
export type Hidden = 'wrongPerson' | 'expiredServed' | 'wrongAccount' | 'overTyped' | 'wrongRate' | 'overPaid';

export interface FollowUp {
  day: number; // day on which the client returns
  client: Client;
}

export interface PlacedItem {
  id: string; // catalog id
  x: number;
  y: number;
  boughtDay: number;
}
