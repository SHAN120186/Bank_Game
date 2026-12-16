import { describe, expect, it } from 'vitest';
import { EventBus } from '../../src/core/EventBus';
import '../../src/core/events';
import { BUTTON_ACTIONS, INPUT_BUFFER_SEC, InputManager, isButtonAction } from '../../src/core/Input';
import { ScriptedSource } from '../../src/core/input/ScriptedSource';
import { TouchSource } from '../../src/core/input/TouchSource';
import { Loc, pluralCategory } from '../../src/core/Loc';
import { FIXED_DT } from '../../src/core/Loop';
import { registerLocales } from '../../src/core/registries';
import {
  LocalStorageSaveSystem,
  SAVE_KEY,
  defaultSaveData,
  type KeyValueStorage,
} from '../../src/core/SaveSystem';
import { Settings } from '../../src/core/Settings';
import { LANGS } from '../../src/core/types';

function memoryStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe('InputManager (action map)', () => {
  const setup = (): { input: InputManager; script: ScriptedSource } => {
    const input = new InputManager();
    const script = new ScriptedSource();
    input.addSource(script);
    return { input, script };
  };

  it('has the actions the specification names', () => {
    for (const a of ['moveForward', 'moveBack', 'moveLeft', 'moveRight', 'sprint', 'dash', 'visor', 'interact', 'attackLight', 'attackHeavy', 'slot1', 'slot2', 'slot3', 'slot4', 'pause']) {
      expect(BUTTON_ACTIONS).toContain(a);
    }
    expect(isButtonAction('dash')).toBe(true);
    expect(isButtonAction('fly')).toBe(false);
  });

  it('hold / release produce held state and edges', () => {
    const { input, script } = setup();
    script.hold('sprint');
    input.update(FIXED_DT);
    expect(input.isDown('sprint')).toBe(true);
    expect(input.justPressed('sprint')).toBe(true);
    input.update(FIXED_DT);
    expect(input.justPressed('sprint')).toBe(false);
    expect(input.heldTime('sprint')).toBeCloseTo(FIXED_DT, 9);
    script.release('sprint');
    input.update(FIXED_DT);
    expect(input.isDown('sprint')).toBe(false);
    expect(input.wasReleased('sprint')).toBe(true);
    expect(input.heldTime('sprint')).toBe(0);
    input.update(FIXED_DT);
    expect(input.wasReleased('sprint')).toBe(false);
  });

  it('a tap is buffered for 0.12 s and fires once when consumed', () => {
    const { input, script } = setup();
    script.press('dash');
    input.update(FIXED_DT);
    expect(input.wasPressed('dash')).toBe(true);
    // Still fresh a few steps later (inside the buffer) although the button is up again.
    for (let i = 0; i < 5; i++) input.update(FIXED_DT);
    expect(input.isDown('dash')).toBe(false);
    expect(input.wasPressed('dash')).toBe(true);
    expect(input.consumePress('dash')).toBe(true);
    expect(input.consumePress('dash')).toBe(false);
    script.press('dash');
    input.update(FIXED_DT);
    const steps = Math.ceil(INPUT_BUFFER_SEC / FIXED_DT) + 1;
    for (let i = 0; i < steps; i++) input.update(FIXED_DT);
    expect(input.wasPressed('dash')).toBe(false);
  });

  it('combines digital directions into a unit move vector', () => {
    const { input, script } = setup();
    script.hold('moveForward');
    script.hold('moveRight');
    input.update(FIXED_DT);
    expect(Math.hypot(input.move.x, input.move.y)).toBeCloseTo(1, 9);
    expect(input.move.x).toBeCloseTo(Math.SQRT1_2, 9);
    expect(input.move.y).toBeCloseTo(Math.SQRT1_2, 9);
    script.releaseAll();
    script.setAxis('move', -0.5, 0);
    input.update(FIXED_DT);
    expect(input.move).toEqual({ x: -0.5, y: 0 });
    script.setAxis('move', 0, 0);
    script.addLook(0.2, -0.1);
    input.update(FIXED_DT);
    expect(input.look.x).toBeCloseTo(0.2, 9);
    expect(input.look.y).toBeCloseTo(-0.1, 9);
    input.update(FIXED_DT);
    expect(input.look).toEqual({ x: 0, y: 0 });
  });

  it('reset releases everything; scripted input does not change the reported device', () => {
    const bus = new EventBus();
    const input = new InputManager(bus);
    const script = new ScriptedSource();
    input.addSource(script);
    let changed = 0;
    bus.on('inputDeviceChanged', () => changed++);
    script.hold('interact');
    input.update(FIXED_DT);
    expect(input.lastDevice).toBe('keyboard');
    expect(changed).toBe(0);
    input.reset();
    input.update(FIXED_DT);
    expect(input.isDown('interact')).toBe(false);
    expect(script.isHeld('interact')).toBe(false);
    expect(() => script.press('nope' as never)).toThrow(/unknown action/);
  });

  it('touch source: virtual stick and buttons feed the same actions', () => {
    const bus = new EventBus();
    const input = new InputManager(bus);
    const touch = new TouchSource();
    input.addSource(touch);
    const devices: string[] = [];
    bus.on('inputDeviceChanged', (e) => devices.push(e.device));
    touch.setStick(0, 1);
    touch.setButton('sprint', true);
    touch.tapButton('dash');
    input.update(FIXED_DT);
    expect(input.move.y).toBeCloseTo(1, 9);
    expect(input.isDown('sprint')).toBe(true);
    expect(input.wasPressed('dash')).toBe(true);
    expect(input.lastDevice).toBe('touch');
    expect(devices).toEqual(['touch']);
    touch.setStick(0, 0);
    touch.setButton('sprint', false);
    input.update(FIXED_DT);
    expect(input.move.y).toBe(0);
    expect(input.isDown('sprint')).toBe(false);
  });
});

describe('Loc', () => {
  it('interpolates, pluralises and falls back RU -> EN -> key', () => {
    const warnings: string[] = [];
    const loc = new Loc(undefined, { warn: (m) => warnings.push(m) });
    loc.registerNamespace('ru', 't', { hello: 'Привет, {name}!', cups: { one: '{count} чашка', few: '{count} чашки', many: '{count} чашек', other: '{count} чашки' }, onlyRu: 'только RU' });
    loc.registerNamespace('en', 't', { hello: 'Hello, {name}!', cups: { one: '{count} cup', other: '{count} cups' }, deep: { er: { key: 'deep' } }, onlyEn: 'EN only' });
    loc.registerNamespace('uz', 't', { hello: 'Salom, {name}!' });
    expect(loc.lang).toBe('ru');
    expect(loc.t('t.hello', { name: 'Алекс' })).toBe('Привет, Алекс!');
    expect(loc.t('t.cups', { count: 1 })).toBe('1 чашка');
    expect(loc.t('t.cups', { count: 3 })).toBe('3 чашки');
    expect(loc.t('t.cups', { count: 5 })).toBe('5 чашек');
    expect(loc.t('t.cups', { count: 21 })).toBe('21 чашка');
    expect(loc.t('t.cups', { count: 11 })).toBe('11 чашек');
    expect(loc.t('t.onlyEn')).toBe('EN only');
    expect(loc.t('t.missing')).toBe('t.missing');
    expect(warnings).toHaveLength(2);
    loc.setLang('en');
    expect(loc.t('t.cups', { count: 1 })).toBe('1 cup');
    expect(loc.t('t.cups', { count: 2 })).toBe('2 cups');
    expect(loc.t('t.deep.er.key')).toBe('deep');
    expect(loc.t('t.hello', {})).toBe('Hello, {name}!');
    loc.setLang('uz');
    expect(loc.t('t.hello', { name: 'Aleks' })).toBe('Salom, Aleks!');
    expect(loc.t('t.onlyRu')).toBe('только RU');
    expect(loc.has('t.onlyRu')).toBe(false);
    expect(loc.has('t.onlyRu', 'ru')).toBe(true);
  });

  it('publishes languageChanged once per real change', () => {
    const bus = new EventBus();
    const loc = new Loc(bus, { warn: null });
    const seen: string[] = [];
    bus.on('languageChanged', (e) => seen.push(`${e.previous}>${e.lang}`));
    expect(loc.setLang('ru')).toBe(false);
    expect(loc.setLang('uz')).toBe(true);
    expect(loc.setLang('xx' as never)).toBe(false);
    expect(seen).toEqual(['ru>uz']);
    expect(loc.languages).toEqual(['ru', 'en', 'uz']);
  });

  it('built-in plural rules', () => {
    expect(pluralCategory('ru', 1)).toBe('one');
    expect(pluralCategory('ru', 22)).toBe('few');
    expect(pluralCategory('ru', 12)).toBe('many');
    expect(pluralCategory('ru', 1.5)).toBe('other');
    expect(pluralCategory('en', 1)).toBe('one');
    expect(pluralCategory('uz', 5)).toBe('other');
  });

  describe('shipped locale files', () => {
    const loc = new Loc(undefined, { warn: null });
    registerLocales(loc);

    it('registers the same namespaces for RU, EN and UZ', () => {
      const ru = loc.namespacesOf('ru');
      expect(ru.length).toBeGreaterThanOrEqual(5);
      expect(ru).toEqual(expect.arrayContaining(['common', 'menu', 'hud', 'interact', 'lobby', 'upgrades']));
      expect(loc.namespacesOf('en')).toEqual(ru);
      expect(loc.namespacesOf('uz')).toEqual(ru);
    });

    it('every key exists in all three languages', () => {
      const ru = loc.keysOf('ru');
      expect(ru.length).toBeGreaterThan(40);
      expect(loc.keysOf('en')).toEqual(ru);
      expect(loc.keysOf('uz')).toEqual(ru);
    });

    it('no text is empty and placeholders agree between languages', () => {
      const texts = (lang: (typeof LANGS)[number], key: string): string[] => {
        loc.setLang(lang);
        // Plural sets resolve differently per count; sample the usual categories.
        return [1, 2, 5].map((count) => loc.t(key, { count }));
      };
      for (const key of loc.keysOf('ru')) {
        const placeholders = (lang: (typeof LANGS)[number]): string[] => {
          loc.setLang(lang);
          const raw = [0, 1, 2, 5].map((count) => loc.t(key, { count })).join(' ');
          return [...new Set(raw.match(/\{\w+\}/g) ?? [])].sort();
        };
        for (const lang of LANGS) for (const text of texts(lang, key)) expect(text.trim().length, `${lang}:${key}`).toBeGreaterThan(0);
        expect(placeholders('en'), key).toEqual(placeholders('ru'));
        expect(placeholders('uz'), key).toEqual(placeholders('ru'));
      }
      loc.setLang('ru');
    });

    it('uses the original canon and correct Uzbek letters', () => {
      loc.setLang('ru');
      expect(loc.t('common.title')).toBe('Free Teller');
      expect(loc.t('common.hero')).toBe('Алекс');
      expect(loc.t('common.auditors')).toBe('Аудиторы');
      expect(loc.t('common.chiefAuditor')).toBe('Главный Аудитор');
      expect(loc.t('interact.coffee')).toBe('Взять кофе');
      expect(loc.t('upgrades.branch.employee.name')).toBe('Сотрудник месяца');
      expect(loc.t('upgrades.branch.visor.name')).toBe('Очки 2.0');
      expect(loc.t('upgrades.branch.security.name')).toBe('Служба безопасности');
      loc.setLang('en');
      expect(loc.t('common.hero')).toBe('Alex');
      expect(loc.t('common.bank')).toBe('Meridian Bank');
      expect(loc.t('common.auditors')).toBe('The Auditors');
      expect(loc.t('common.chiefAuditor')).toBe('The Chief Auditor');
      loc.setLang('uz');
      for (const key of loc.keysOf('uz')) {
        const text = [1, 5].map((count) => loc.t(key, { count })).join(' ');
        // oʻ and gʻ are written with U+02BB, never with an apostrophe, quote or backtick.
        expect(/[oOgG]['’‘`´]/.test(text), `uz:${key} = ${text}`).toBe(false);
      }
      loc.setLang('ru');
    });
  });
});

describe('SaveSystem', () => {
  it('round-trips through storage with a checksum', () => {
    const storage = memoryStorage();
    const a = new LocalStorageSaveSystem(storage);
    a.load();
    expect(a.persistent).toBe(true);
    expect(a.data).toEqual(defaultSaveData());
    a.data.profile.totalXp = 4321;
    a.data.profile.upgrades['coffee-master'] = 2;
    a.data.settings.lang = 'uz';
    a.setModule('score', { best: 7 });
    expect(a.commit()).toBe(true);
    expect(storage.map.has(SAVE_KEY)).toBe(true);

    const b = new LocalStorageSaveSystem(storage);
    b.load();
    expect(b.data.profile.totalXp).toBe(4321);
    expect(b.data.profile.upgrades).toEqual({ 'coffee-master': 2 });
    expect(b.data.settings.lang).toBe('uz');
    expect(b.getModule('score', { best: 0 })).toEqual({ best: 7 });
    expect(b.getModule('other', { n: 1 })).toEqual({ n: 1 });
  });

  it('falls back to defaults on corrupted or tampered data', () => {
    const storage = memoryStorage();
    const a = new LocalStorageSaveSystem(storage);
    a.load();
    a.data.profile.currency = 999;
    a.commit();
    const raw = storage.map.get(SAVE_KEY) as string;
    storage.map.set(SAVE_KEY, raw.replace('999', '998'));
    const tampered = new LocalStorageSaveSystem(storage);
    expect(tampered.load().profile.currency).toBe(0);
    storage.map.set(SAVE_KEY, '{not json');
    const broken = new LocalStorageSaveSystem(storage);
    expect(() => broken.load()).not.toThrow();
    expect(broken.data).toEqual(defaultSaveData());
  });

  it('works without storage and with storage that throws', () => {
    const none = new LocalStorageSaveSystem(null);
    none.load();
    none.data.profile.day = 3;
    expect(none.commit()).toBe(false);
    expect(none.persistent).toBe(false);
    expect(none.data.profile.day).toBe(3);

    const throwing: KeyValueStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const save = new LocalStorageSaveSystem(throwing);
    expect(() => save.load()).not.toThrow();
    save.data.profile.day = 2;
    expect(() => save.commit()).not.toThrow();
    expect(save.commit()).toBe(false);
    expect(() => save.reset()).not.toThrow();
    expect(save.data.profile.day).toBe(1);
  });

  it("reset('profile') keeps settings and the leaderboard", () => {
    const save = new LocalStorageSaveSystem(memoryStorage());
    save.load();
    save.data.settings.lang = 'en';
    save.data.leaderboard.push({ name: 'A', score: 10, level: 2, day: 1, date: '2026-01-01' });
    save.data.profile.totalXp = 500;
    save.data.hasProgress = true;
    save.reset('profile');
    expect(save.data.profile.totalXp).toBe(0);
    expect(save.data.hasProgress).toBe(false);
    expect(save.data.settings.lang).toBe('en');
    expect(save.data.leaderboard).toHaveLength(1);
    save.reset();
    // Everything is back to the defaults except the commit counter: a wiped save stays newer than
    // any copy a mirror took before the wipe.
    expect(save.data.revision).toBe(2);
    expect(save.data).toEqual({ ...defaultSaveData(), revision: 2 });
  });

  it('fills fields missing from an older save with defaults', () => {
    const storage = memoryStorage();
    const a = new LocalStorageSaveSystem(storage);
    a.load();
    delete (a.data.settings as Partial<typeof a.data.settings>).reduceFlashing;
    delete (a.data.profile as Partial<typeof a.data.profile>).karmaMultiplier;
    a.commit();
    const b = new LocalStorageSaveSystem(storage);
    b.load();
    expect(b.data.settings.reduceFlashing).toBe(false);
    expect(b.data.profile.karmaMultiplier).toBe(1);
  });

  it('Settings persists and publishes settingsChanged', () => {
    const storage = memoryStorage();
    const save = new LocalStorageSaveSystem(storage);
    save.load();
    const bus = new EventBus();
    const settings = new Settings(save, bus);
    const seen: string[] = [];
    bus.on('settingsChanged', (e) => seen.push(`${e.key}=${String(e.value)}`));
    settings.set('reduceFlashing', true);
    settings.set('reduceFlashing', true);
    settings.set('lang', 'en');
    expect(seen).toEqual(['reduceFlashing=true', 'lang=en']);
    expect(settings.get('lang')).toBe('en');
    const again = new LocalStorageSaveSystem(storage);
    again.load();
    expect(again.data.settings.reduceFlashing).toBe(true);
    expect(settings.all()).toEqual(again.data.settings);
  });
});
