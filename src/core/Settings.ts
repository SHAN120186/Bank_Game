import type { EventBus } from './EventBus';
import type { Registry } from './Registry';
import type { ISaveSystem, SettingsData } from './SaveSystem';
import { normalizeSetting, type SettingDescriptor, type SettingGroup } from './SettingsSchema';

/**
 * Player settings, stored in the save. `set` persists immediately and publishes `settingsChanged`
 * so whoever cares (renderer, audio, loc, camera) can react.
 *
 * Every setting has a SettingDescriptor (src/configs/settings/*.ts): the settings screen draws its
 * controls from `descriptors()`, and a setting added by another module gets its default, its
 * range check and its place in the save from its descriptor alone.
 */
export class Settings {
  private registry: Registry<SettingDescriptor> | null = null;

  constructor(
    private readonly save: ISaveSystem,
    private readonly events: EventBus,
  ) {}

  /** Connects the descriptor registry and makes the stored values valid for it. Called once at boot. */
  useDescriptors(registry: Registry<SettingDescriptor>): void {
    this.registry = registry;
    const stored = this.save.data.settings as unknown as Record<string, unknown>;
    for (const d of registry.all()) {
      if (stored[d.key] === undefined) continue;
      stored[d.key] = normalizeSetting(d, stored[d.key]);
    }
  }

  /** The stored value, or the descriptor's default for a setting that was never changed. */
  get<K extends keyof SettingsData>(key: K): SettingsData[K] {
    const value = this.save.data.settings[key];
    if (value !== undefined) return value;
    return this.describe(key)?.defaultValue as SettingsData[K];
  }

  set<K extends keyof SettingsData>(key: K, value: SettingsData[K]): void {
    const settings = this.save.data.settings;
    const descriptor = this.describe(key);
    const next = (descriptor ? normalizeSetting(descriptor, value) : value) as SettingsData[K];
    if (this.get(key) === next && settings[key] !== undefined) return;
    settings[key] = next;
    this.save.commit();
    this.events.emit('settingsChanged', { key, value: next });
  }

  /** Back to the descriptor's default. */
  reset<K extends keyof SettingsData>(key: K): void {
    const descriptor = this.describe(key);
    if (descriptor) this.set(key, descriptor.defaultValue as SettingsData[K]);
  }

  /** The descriptor of a setting, if one is registered. */
  describe(key: keyof SettingsData): SettingDescriptor | undefined {
    return this.registry?.get(key as string) ?? this.registry?.all().find((d) => d.key === key);
  }

  /** Every registered descriptor in display order, optionally of one group. */
  descriptors(group?: SettingGroup): readonly SettingDescriptor[] {
    const all = this.registry?.all() ?? [];
    return group ? all.filter((d) => d.group === group) : all;
  }

  /** A copy of all settings (registered defaults filled in). */
  all(): SettingsData {
    const out = { ...this.save.data.settings } as unknown as Record<string, unknown>;
    for (const d of this.registry?.all() ?? []) if (out[d.key] === undefined) out[d.key] = d.defaultValue;
    return out as unknown as SettingsData;
  }
}
