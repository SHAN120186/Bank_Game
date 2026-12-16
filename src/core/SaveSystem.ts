import { DEFAULT_LANG, type Lang } from './types';

/**
 * Save data. Versioned JSON with a checksum; stored in localStorage when it works and kept in
 * memory otherwise (sandboxed frames may have no storage at all - the game must still run).
 *
 * Content modules keep their own data under `modules[<their id>]` (see getModule/setModule) so
 * they never have to edit this file. When the shape of SaveData changes incompatibly, bump
 * SAVE_VERSION and register a migration from the previous version.
 */
export const SAVE_VERSION = 1;
export const SAVE_KEY = 'free-teller.save.v1';

export type QualityPreset = 'low' | 'medium' | 'high';

/** The settings the foundation itself owns. */
export interface CoreSettingsData {
  lang: Lang;
  /** 'auto' picks a preset from the detected GPU at boot. */
  quality: QualityPreset | 'auto';
  /** Tones down glitch, flashes and screen shake. */
  reduceFlashing: boolean;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  invertY: boolean;
  /** Multiplier for mouse/touch/stick look speed (1 = default). */
  lookSensitivity: number;
  /** Ask for pointer lock on canvas click (only ever requested inside the click handler). */
  pointerLock: boolean;
  showFps: boolean;
}

/**
 * The stored settings. Another module adds its own by declaration merging plus a descriptor in
 * src/configs/settings/ (see SettingsSchema.ts); such keys are saved and loaded like the core ones.
 * A merged key has no entry in the stored object until the player changes it: read it through
 * ctx.settings.get(), which answers with the descriptor's default.
 */
export interface SettingsData extends CoreSettingsData {}

export interface ProfileData {
  level: number;
  /** Total XP earned over the whole career (the level is derived from it). */
  totalXp: number;
  /** Spendable currency for the upgrade hub. */
  currency: number;
  /** 1.0 .. 3.0 */
  karmaMultiplier: number;
  /** 1-based day counter (the four floors repeat every day). */
  day: number;
  /** Index into the floor order of the floor to play next. */
  floorIndex: number;
  /** Upgrade id -> purchased rank. */
  upgrades: Record<string, number>;
  /** Item id -> count (gadget charges etc.). */
  inventory: Record<string, number>;
  /** True once the hero owns the visor. */
  hasVisor: boolean;
  bestCombo: number;
  totalScore: number;
}

export interface LeaderboardEntry {
  name: string;
  score: number;
  level: number;
  day: number;
  /** ISO date string. */
  date: string;
}

export interface SaveData {
  /** True when there is a run to continue from the main menu. */
  hasProgress: boolean;
  profile: ProfileData;
  settings: SettingsData;
  /** Local top-10, best first. */
  leaderboard: LeaderboardEntry[];
  /** Free-form per-module data, keyed by module id. Must be JSON-serialisable. */
  modules: Record<string, unknown>;
}

export function defaultSettings(): SettingsData {
  const core: CoreSettingsData = {
    lang: DEFAULT_LANG,
    quality: 'auto',
    reduceFlashing: false,
    masterVolume: 0.8,
    musicVolume: 0.6,
    sfxVolume: 0.9,
    invertY: false,
    lookSensitivity: 1,
    pointerLock: false,
    showFps: false,
  };
  // Keys that other modules merge into SettingsData are deliberately absent: their defaults live in
  // their descriptors, so adding a setting never requires an edit here.
  return core as SettingsData;
}

export function defaultProfile(): ProfileData {
  return {
    level: 1,
    totalXp: 0,
    currency: 0,
    karmaMultiplier: 1,
    day: 1,
    floorIndex: 0,
    upgrades: {},
    inventory: {},
    hasVisor: false,
    bestCombo: 0,
    totalScore: 0,
  };
}

export function defaultSaveData(): SaveData {
  return {
    hasProgress: false,
    profile: defaultProfile(),
    settings: defaultSettings(),
    leaderboard: [],
    modules: {},
  };
}

/** Upgrades raw data of version `from` to version `from + 1`. */
export type SaveMigration = (data: Record<string, unknown>) => Record<string, unknown>;

export interface ISaveSystem {
  /** Live in-memory data. Mutate it, then call commit() to persist. */
  readonly data: SaveData;
  /** False when running on the in-memory fallback (nothing survives a reload). */
  readonly persistent: boolean;
  /** Reads storage into `data`. Never throws; falls back to defaults on any problem. */
  load(): SaveData;
  /** Writes `data` to storage. Never throws. Returns true when it reached persistent storage. */
  commit(): boolean;
  /** Restores defaults ('profile' keeps settings and the leaderboard) and commits. */
  reset(scope?: 'all' | 'profile'): void;
  /** Typed access to a module's private bag; `fallback` is stored and returned when absent. */
  getModule<T>(id: string, fallback: T): T;
  setModule<T>(id: string, value: T): void;
  /** Registers a migration from version `from` to `from + 1`. */
  registerMigration(from: number, migrate: SaveMigration): void;
}

/** The subset of the Web Storage API we need (lets tests inject a fake). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface Envelope {
  v: number;
  sum: string;
  data: unknown;
}

/** FNV-1a over the UTF-16 code units, hex. Detects accidental corruption and casual edits. */
export function checksum(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Returns window.localStorage when it exists AND works, otherwise null. Never throws. */
export function safeLocalStorage(): KeyValueStorage | null {
  try {
    if (typeof window === 'undefined') return null;
    const storage = window.localStorage;
    if (!storage) return null;
    const probe = '__ft_probe__';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Copies known fields of `source` over `target` when the types match (deep for plain objects). */
function mergeKnown<T extends object>(target: T, source: unknown): T {
  if (!isRecord(source)) return target;
  const out = target as Record<string, unknown>;
  for (const key of Object.keys(out)) {
    const def = out[key];
    const val = source[key];
    if (val === undefined || val === null) continue;
    if (Array.isArray(def)) {
      if (Array.isArray(val)) out[key] = val;
    } else if (isRecord(def)) {
      if (isRecord(val)) {
        // Open-ended maps (upgrades, inventory, modules) take the saved object as is.
        out[key] = Object.keys(def).length === 0 ? { ...val } : mergeKnown({ ...def }, val);
      }
    } else if (typeof def === typeof val) {
      if (typeof val !== 'number' || Number.isFinite(val)) out[key] = val;
    }
  }
  return target;
}

export class LocalStorageSaveSystem implements ISaveSystem {
  private _data: SaveData = defaultSaveData();
  private readonly memory = new Map<string, string>();
  private readonly migrations = new Map<number, SaveMigration>();
  private storage: KeyValueStorage | null;

  /**
   * @param storage Pass `safeLocalStorage()` in the browser, `null` for memory only, or a fake in tests.
   * @param key Storage key.
   */
  constructor(
    storage: KeyValueStorage | null = safeLocalStorage(),
    private readonly key: string = SAVE_KEY,
  ) {
    this.storage = storage;
  }

  get data(): SaveData {
    return this._data;
  }

  get persistent(): boolean {
    return this.storage !== null;
  }

  registerMigration(from: number, migrate: SaveMigration): void {
    this.migrations.set(from, migrate);
  }

  load(): SaveData {
    const fresh = defaultSaveData();
    const raw = this.read();
    if (raw) {
      const parsed = this.parse(raw);
      if (parsed) {
        mergeKnown(fresh, parsed);
        // Settings added by other modules are not in the defaults: keep their plain values as saved
        // (the Settings class checks them against their descriptors).
        const saved = parsed.settings;
        if (isRecord(saved)) {
          const settings = fresh.settings as unknown as Record<string, unknown>;
          for (const key of Object.keys(saved)) {
            if (key in settings || key === '__proto__') continue;
            const value = saved[key];
            if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
              settings[key] = value;
            }
          }
        }
      }
    }
    this.sanitize(fresh);
    this._data = fresh;
    return this._data;
  }

  commit(): boolean {
    let text: string;
    try {
      const body = JSON.stringify(this._data);
      const envelope: Envelope = { v: SAVE_VERSION, sum: checksum(body), data: JSON.parse(body) as unknown };
      text = JSON.stringify(envelope);
    } catch (error) {
      console.warn('[Save] data is not serialisable, nothing written', error);
      return false;
    }
    this.memory.set(this.key, text);
    if (!this.storage) return false;
    try {
      this.storage.setItem(this.key, text);
      return true;
    } catch {
      // Quota exceeded or storage revoked: keep playing from memory.
      this.storage = null;
      return false;
    }
  }

  reset(scope: 'all' | 'profile' = 'all'): void {
    if (scope === 'profile') {
      this._data.profile = defaultProfile();
      this._data.hasProgress = false;
      this._data.modules = {};
    } else {
      this._data = defaultSaveData();
    }
    this.commit();
  }

  getModule<T>(id: string, fallback: T): T {
    const bag = this._data.modules;
    if (!(id in bag) || bag[id] === undefined || bag[id] === null) bag[id] = fallback;
    return bag[id] as T;
  }

  setModule<T>(id: string, value: T): void {
    this._data.modules[id] = value;
  }

  private read(): string | null {
    if (this.storage) {
      try {
        const text = this.storage.getItem(this.key);
        if (typeof text === 'string') return text;
      } catch {
        this.storage = null;
      }
    }
    return this.memory.get(this.key) ?? null;
  }

  /** Validates the envelope, verifies the checksum, runs migrations. Returns null when unusable. */
  private parse(raw: string): Record<string, unknown> | null {
    try {
      const envelope = JSON.parse(raw) as Partial<Envelope> | null;
      if (!envelope || typeof envelope.v !== 'number' || typeof envelope.sum !== 'string' || !isRecord(envelope.data)) {
        return null;
      }
      if (checksum(JSON.stringify(envelope.data)) !== envelope.sum) {
        console.warn('[Save] checksum mismatch, starting from defaults');
        return null;
      }
      if (envelope.v > SAVE_VERSION) return null;
      let data = envelope.data;
      for (let v = envelope.v; v < SAVE_VERSION; v++) {
        const migrate = this.migrations.get(v);
        if (!migrate) return null;
        data = migrate(data);
        if (!isRecord(data)) return null;
      }
      return data;
    } catch {
      return null;
    }
  }

  private sanitize(data: SaveData): void {
    const p = data.profile;
    p.level = Math.min(100, Math.max(1, Math.floor(p.level)));
    p.totalXp = Math.max(0, p.totalXp);
    p.currency = Math.max(0, Math.floor(p.currency));
    p.karmaMultiplier = Math.min(3, Math.max(1, p.karmaMultiplier));
    p.day = Math.max(1, Math.floor(p.day));
    p.floorIndex = Math.max(0, Math.floor(p.floorIndex));
    p.totalScore = Math.max(0, Math.floor(p.totalScore));
    p.bestCombo = Math.max(0, Math.floor(p.bestCombo));
    const s = data.settings;
    if (s.lang !== 'ru' && s.lang !== 'en' && s.lang !== 'uz') s.lang = DEFAULT_LANG;
    if (s.quality !== 'low' && s.quality !== 'medium' && s.quality !== 'high' && s.quality !== 'auto') s.quality = 'auto';
    s.masterVolume = Math.min(1, Math.max(0, s.masterVolume));
    s.musicVolume = Math.min(1, Math.max(0, s.musicVolume));
    s.sfxVolume = Math.min(1, Math.max(0, s.sfxVolume));
    s.lookSensitivity = Math.min(3, Math.max(0.2, s.lookSensitivity));
    data.leaderboard = data.leaderboard
      .filter((e) => isRecord(e) && typeof e.score === 'number' && typeof e.name === 'string')
      .slice(0, 10);
  }
}
