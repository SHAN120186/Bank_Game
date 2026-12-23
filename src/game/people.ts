import type { Rng } from './rng';
import type { Face, Lang } from './types';

const MALE = ['Шохрух', 'Жамшид', 'Отабек', 'Улугбек', 'Фаррух', 'Бекзод', 'Алишер', 'Тимур', 'Акбар', 'Нодир', 'Равшан', 'Анвар', 'Иброхим', 'Сарвар', 'Достон'];
const FEMALE = ['Дилноза', 'Гульнора', 'Мадина', 'Шахноза', 'Нигора', 'Зарина', 'Лола', 'Севара', 'Дилфуза', 'Камила', 'Малохат', 'Барно', 'Насиба', 'Юлдуз', 'Феруза'];
const SURNAMES = ['Рахимов', 'Каримов', 'Юсупов', 'Назаров', 'Турсунов', 'Алиев', 'Хасанов', 'Саидов', 'Мирзаев', 'Исмоилов', 'Абдуллаев', 'Холматов', 'Эргашев', 'Усмонов', 'Ташпулатов'];

export function femaleSurname(s: string): string {
  return s.endsWith('ов') || s.endsWith('ев') ? `${s}а` : s;
}

export function randomFace(rng: Rng, female: boolean, age: 0 | 1 | 2): Face {
  return {
    female,
    age,
    skin: rng.int(0, 3),
    shape: rng.int(0, 2) as Face['shape'],
    brows: rng.int(0, 2) as Face['brows'],
    ears: rng.int(0, 1) as Face['ears'],
    mole: rng.pick([0, 0, 1, 2] as const),
    hair: rng.int(0, 3),
    hairColor: age === 2 ? 3 : rng.int(0, 2),
    beard: !female && age > 0 && rng.chance(0.35),
    glasses: rng.chance(age === 2 ? 0.5 : 0.2),
  };
}

/** Same person, changed only in what people change (hair, beard, glasses). */
export function restyle(rng: Rng, f: Face): Face {
  const g = { ...f };
  const k = rng.int(0, 2);
  if (k === 0) g.hair = (f.hair + 1 + rng.int(0, 2)) % 4;
  else if (k === 1 && !f.female) g.beard = !f.beard;
  else g.glasses = !f.glasses;
  return g;
}

export type StableTrait = 'shape' | 'brows' | 'ears' | 'mole';
export const STABLE_TRAITS: readonly StableTrait[] = ['shape', 'brows', 'ears', 'mole'];

/** Loose hair or a headscarf covers the ears; only a bun leaves them open. */
export function hidesEars(f: Face): boolean {
  return f.female && f.hair !== 1;
}

/** Traits a player can really compare on two portraits: a hidden difference would be unfair. */
export function comparableTraits(a: Face, b: Face): StableTrait[] {
  const shown: Record<StableTrait, (f: Face) => boolean> = {
    ears: (f) => !hidesEars(f),
    shape: (f) => !f.beard, // a beard hides the jaw line
    brows: () => true,
    mole: () => true,
  };
  return STABLE_TRAITS.filter((t) => shown[t](a) && shown[t](b));
}

/** A different person who differs from f in exactly one stable trait (the impostor). */
export function impostor(rng: Rng, f: Face, traits: readonly StableTrait[] = STABLE_TRAITS): { face: Face; trait: StableTrait } {
  const trait = rng.pick(traits);
  const g = { ...f };
  if (trait === 'shape') g.shape = ((f.shape + 1 + rng.int(0, 1)) % 3) as Face['shape'];
  if (trait === 'brows') g.brows = ((f.brows + 1 + rng.int(0, 1)) % 3) as Face['brows'];
  if (trait === 'ears') g.ears = (1 - f.ears) as Face['ears'];
  if (trait === 'mole') g.mole = (f.mole === 0 ? rng.int(1, 2) : 0) as Face['mole'];
  return { face: g, trait };
}

export function sameStable(a: Face, b: Face): boolean {
  return a.shape === b.shape && a.brows === b.brows && a.ears === b.ears && a.mole === b.mole;
}

export function randomPerson(rng: Rng, opts: { age?: 0 | 1 | 2; lang?: Lang } = {}): { name: string; face: Face; lang: Lang } {
  const female = rng.chance(0.5);
  const age = opts.age ?? (rng.pick([0, 1, 1, 2] as const));
  const first = rng.pick(female ? FEMALE : MALE);
  const sur = rng.pick(SURNAMES);
  const name = `${first} ${female ? femaleSurname(sur) : sur}`;
  const lang: Lang = opts.lang ?? (rng.chance(0.55) ? 'uz' : rng.chance(0.9) ? 'ru' : 'en');
  return { name, face: randomFace(rng, female, age), lang };
}

/** A similar-looking but different name (one letter swapped), for the "name" trap. */
export function nearName(rng: Rng, name: string): string {
  const swaps: [string, string][] = [
    ['Дилноза', 'Дилфуза'],
    ['Шохрух', 'Шахрух'],
    ['Нодир', 'Надир'],
    ['Рахимов', 'Рахманов'],
    ['Каримов', 'Карамов'],
    ['Юсупов', 'Юнусов'],
    ['Назаров', 'Насыров'],
    ['Алиев', 'Алимов'],
  ];
  for (const [a, b] of rng.shuffle([...swaps])) {
    if (name.includes(a)) return name.replace(a, b);
  }
  // fallback: change the surname to a different one from the list
  const parts = name.split(' ');
  const sur = parts[1] ?? '';
  const female = sur.endsWith('а');
  let other = rng.pick(SURNAMES);
  if (female) other = femaleSurname(other);
  if (other === sur) other = female ? 'Холматова' : 'Холматов';
  return `${parts[0]} ${other}`;
}

export const GREETING: Record<Lang, string> = {
  uz: 'Assalomu alaykum!',
  ru: 'Здравствуйте!',
  en: 'Hello!',
};

/** What a teller answers to each greeting. */
export const REPLY: Record<Lang, string> = {
  uz: 'Va alaykum assalom!',
  ru: 'Здравствуйте!',
  en: 'Hello!',
};
