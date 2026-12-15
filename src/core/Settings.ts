import type { EventBus } from './EventBus';
import type { ISaveSystem, SettingsData } from './SaveSystem';

/**
 * Player settings, stored in the save. `set` persists immediately and publishes `settingsChanged`
 * so whoever cares (renderer, audio, loc, camera) can react.
 */
export class Settings {
  constructor(
    private readonly save: ISaveSystem,
    private readonly events: EventBus,
  ) {}

  get<K extends keyof SettingsData>(key: K): SettingsData[K] {
    return this.save.data.settings[key];
  }

  set<K extends keyof SettingsData>(key: K, value: SettingsData[K]): void {
    const settings = this.save.data.settings;
    if (settings[key] === value) return;
    settings[key] = value;
    this.save.commit();
    this.events.emit('settingsChanged', { key, value });
  }

  /** A copy of all settings. */
  all(): SettingsData {
    return { ...this.save.data.settings };
  }
}
