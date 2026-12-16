import type { GameContext } from './GameContext';
import type { RegistryEntry } from './Registry';
import type { SettingsData } from './SaveSystem';

/**
 * Description of one player setting: what the settings screen needs to draw a control for it and
 * what the save needs to keep its value sane. One file (or an array in one file) per group in
 * `src/configs/settings/`, default-exporting SettingDescriptor(s); the registry discovers them.
 *
 * A module that adds its own setting:
 *
 *   // src/configs/settings/my-module.ts
 *   declare module '../../core/SaveSystem' { interface SettingsData { subtitles: boolean } }
 *   export default defineSetting({ id: 'subtitles', key: 'subtitles', group: 'accessibility',
 *     control: 'toggle', labelKey: 'settings.subtitles.label', defaultValue: true });
 *
 * The value is read with ctx.settings.get('subtitles') (the descriptor's default until the player
 * changes it), written with ctx.settings.set(...), persisted with the save, and announced through
 * `settingsChanged`.
 */
export type SettingGroup = 'language' | 'video' | 'audio' | 'controls' | 'accessibility' | 'gameplay';
export const SETTING_GROUPS: readonly SettingGroup[] = ['language', 'video', 'audio', 'controls', 'accessibility', 'gameplay'];

export type SettingControl = 'toggle' | 'slider' | 'choice';

export interface SettingOption<V> {
  value: V;
  /** Loc key of the option's label. */
  labelKey: string;
}

export interface SettingDescriptor<K extends keyof SettingsData = keyof SettingsData> extends RegistryEntry {
  /** Registry id; by convention the same as `key`. */
  readonly id: string;
  key: K;
  group: SettingGroup;
  control: SettingControl;
  /** Loc keys of the label and of an optional one-line explanation. */
  labelKey: string;
  descKey?: string;
  defaultValue: SettingsData[K];
  /** Sliders: range and step. Stored numbers are clamped to min..max. */
  min?: number;
  max?: number;
  step?: number;
  /** Sliders: how the value is shown ('percent': 0.8 -> "80 %", 'multiplier': 1.5 -> "x1.5"). Default 'number'. */
  format?: 'number' | 'percent' | 'multiplier';
  /** Choices: the allowed values. A stored value outside the list falls back to the default. */
  options?: ReadonlyArray<SettingOption<SettingsData[K]>>;
  /** Hide the control where it makes no sense (pointer lock on a phone). Default: always shown. */
  visibleWhen?(ctx: GameContext): boolean;
}

/** Keeps the key and the value type of a descriptor tied together. */
export function defineSetting<K extends keyof SettingsData>(descriptor: SettingDescriptor<K>): SettingDescriptor {
  return descriptor as unknown as SettingDescriptor;
}

/** A stored value made valid for its descriptor (wrong type or out of range -> default / clamped). */
export function normalizeSetting(descriptor: SettingDescriptor, value: unknown): unknown {
  const fallback = descriptor.defaultValue as unknown;
  if (value === undefined || value === null || typeof value !== typeof fallback) return fallback;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return fallback;
    let v = value;
    if (descriptor.min !== undefined) v = Math.max(descriptor.min, v);
    if (descriptor.max !== undefined) v = Math.min(descriptor.max, v);
    return v;
  }
  if (descriptor.options && !descriptor.options.some((o) => (o.value as unknown) === value)) return fallback;
  return value;
}
