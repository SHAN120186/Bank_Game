import type { EventBus } from './EventBus';
import type { GlobModules } from './Registry';
import { DEFAULT_LANG, LANGS, type Lang } from './types';

/**
 * Localisation service (RU / EN / UZ, runtime switch).
 *
 * Texts live in `src/locales/<lang>/<namespace>.ts`, each file `export default`s a dictionary.
 * A key is addressed as `<namespace>.<path>`; nested objects are addressed with dots:
 *
 *   // src/locales/en/hud.ts
 *   export default { prompt: { coffee: 'Take a coffee' }, cups: { one: '{count} cup', other: '{count} cups' } };
 *   loc.t('hud.prompt.coffee');          // "Take a coffee"
 *   loc.t('hud.cups', { count: 3 });     // "3 cups"
 *
 * Interpolation: `{name}` is replaced by params.name.
 * Plurals: a value that is an object with an `other` field is a plural set; the form is chosen by
 * `params.count` using the language's plural rules (ru: one/few/many, en and uz: one/other).
 * Missing keys fall back: current language -> RU -> EN -> the key itself (with a dev warning).
 */
export type LocParams = Record<string, string | number>;

export interface LocPlural {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

export type LocValue = string | LocPlural | LocDictionary;
export interface LocDictionary {
  [key: string]: LocValue;
}

type FlatEntry = string | LocPlural;

export interface LocOptions {
  lang?: Lang;
  /** Receives missing-key warnings. Default: console.warn in dev builds, silent in production. */
  warn?: ((message: string) => void) | null;
}

const FALLBACK_CHAIN: readonly Lang[] = ['ru', 'en'];

function isPlural(value: unknown): value is LocPlural {
  return typeof value === 'object' && value !== null && typeof (value as LocPlural).other === 'string';
}

/** CLDR plural category without Intl (used when Intl.PluralRules is unavailable). */
export function pluralCategory(lang: Lang, n: number): keyof LocPlural {
  const abs = Math.abs(n);
  if (lang === 'ru') {
    if (!Number.isInteger(abs)) return 'other';
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    if (mod10 === 1 && mod100 !== 11) return 'one';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few';
    return 'many';
  }
  return abs === 1 ? 'one' : 'other';
}

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && (LANGS as readonly string[]).includes(value);
}

export class Loc {
  private readonly tables: Record<Lang, Map<string, FlatEntry>> = {
    ru: new Map(),
    en: new Map(),
    uz: new Map(),
  };
  private readonly namespaces: Record<Lang, Set<string>> = { ru: new Set(), en: new Set(), uz: new Set() };
  private readonly warned = new Set<string>();
  private current: Lang;
  private readonly warn: ((message: string) => void) | null;

  constructor(
    private readonly events?: EventBus,
    options: LocOptions = {},
  ) {
    this.current = options.lang ?? DEFAULT_LANG;
    if (options.warn !== undefined) this.warn = options.warn;
    else this.warn = import.meta.env?.DEV ? (m) => console.warn(m) : null;
  }

  /** Languages offered to the player, in menu order. */
  get languages(): readonly Lang[] {
    return LANGS;
  }

  get lang(): Lang {
    return this.current;
  }

  /** Switches language at runtime and publishes `languageChanged`. Returns false if unchanged/unknown. */
  setLang(lang: Lang): boolean {
    if (!isLang(lang) || lang === this.current) return false;
    const previous = this.current;
    this.current = lang;
    this.events?.emit('languageChanged', { lang, previous });
    return true;
  }

  /** Registers (or extends) one namespace for one language. */
  registerNamespace(lang: Lang, namespace: string, dict: LocDictionary): void {
    this.namespaces[lang].add(namespace);
    this.flatten(this.tables[lang], namespace, dict);
  }

  /**
   * Registers eagerly imported locale modules. Keys of `modules` are paths that end with
   * `/<lang>/<namespace>.ts`; each module default-exports a dictionary.
   */
  registerModules(modules: GlobModules): this {
    for (const path of Object.keys(modules).sort()) {
      const match = /\/(ru|en|uz)\/([^/]+)\.[tj]s$/.exec(path);
      if (!match) continue;
      const dict = (modules[path] as { default?: unknown } | undefined)?.default;
      if (!dict || typeof dict !== 'object') continue;
      this.registerNamespace(match[1] as Lang, match[2] as string, dict as LocDictionary);
    }
    return this;
  }

  /** Namespaces known for a language (sorted). */
  namespacesOf(lang: Lang): string[] {
    return [...this.namespaces[lang]].sort();
  }

  /** Every flat key known for a language (sorted). Used by the consistency test. */
  keysOf(lang: Lang): string[] {
    return [...this.tables[lang].keys()].sort();
  }

  /** True when the key exists in the given (default: current) language, without fallback. */
  has(key: string, lang: Lang = this.current): boolean {
    return this.tables[lang].has(key);
  }

  /** Translates a key. Never throws; returns the key itself when nothing is found. */
  t(key: string, params?: LocParams): string {
    let entry = this.tables[this.current].get(key);
    let lang = this.current;
    if (entry === undefined) {
      for (const fb of FALLBACK_CHAIN) {
        if (fb === this.current) continue;
        entry = this.tables[fb].get(key);
        if (entry !== undefined) {
          lang = fb;
          break;
        }
      }
      this.warnMissing(key, entry === undefined ? null : lang);
      if (entry === undefined) return key;
    }
    let text: string;
    if (typeof entry === 'string') {
      text = entry;
    } else {
      const count = Number(params?.count ?? params?.n ?? 0);
      const category = this.category(lang, count);
      text = entry[category] ?? entry.other;
    }
    return params ? Loc.interpolate(text, params) : text;
  }

  /** Formats a number for the current language (thousands separators etc.). */
  formatNumber(value: number, maximumFractionDigits = 0): string {
    try {
      return new Intl.NumberFormat(Loc.bcp47(this.current), { maximumFractionDigits }).format(value);
    } catch {
      return String(Math.round(value * 10 ** maximumFractionDigits) / 10 ** maximumFractionDigits);
    }
  }

  static interpolate(text: string, params: LocParams): string {
    if (text.indexOf('{') < 0) return text;
    return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
      const v = params[name];
      return v === undefined ? whole : String(v);
    });
  }

  static bcp47(lang: Lang): string {
    return lang === 'ru' ? 'ru-RU' : lang === 'uz' ? 'uz-Latn-UZ' : 'en-US';
  }

  private category(lang: Lang, count: number): keyof LocPlural {
    try {
      if (typeof Intl !== 'undefined' && typeof Intl.PluralRules === 'function') {
        const supported = Intl.PluralRules.supportedLocalesOf([lang]);
        if (supported.length > 0) return new Intl.PluralRules(lang).select(count) as keyof LocPlural;
      }
    } catch {
      /* fall through to the built-in rules */
    }
    return pluralCategory(lang, count);
  }

  private flatten(table: Map<string, FlatEntry>, prefix: string, dict: LocDictionary): void {
    for (const key of Object.keys(dict)) {
      const value = dict[key];
      const path = `${prefix}.${key}`;
      if (typeof value === 'string' || isPlural(value)) table.set(path, value);
      else if (value && typeof value === 'object') this.flatten(table, path, value as LocDictionary);
    }
  }

  private warnMissing(key: string, foundIn: Lang | null): void {
    if (!this.warn) return;
    const id = `${this.current}:${key}`;
    if (this.warned.has(id)) return;
    this.warned.add(id);
    this.warn(
      foundIn
        ? `[Loc] "${key}" is missing in "${this.current}", using "${foundIn}"`
        : `[Loc] "${key}" is missing in every language`,
    );
  }
}
