import type { EnemyTypeDefinition } from '../configs/EnemyDefinition';
import type { FloorDefinition } from '../configs/FloorDefinition';
import type { GadgetDefinition } from '../configs/GadgetDefinition';
import type { UpgradeDefinition } from '../configs/UpgradeDefinition';
import type { InteractableKindDefinition } from '../level/Interactable';
import type { PropDefinition } from '../level/LevelBuilder';
import type { HudWidgetDefinition, UIScreenDefinition } from '../ui/UIRoot';
import type { Registries } from './GameContext';
import type { Loc } from './Loc';
import { Registry, type GlobModules } from './Registry';
import type { SettingDescriptor } from './SettingsSchema';
import type { GamePlugin } from './Systems';

/**
 * Auto-discovery of content. Adding a file in one of these folders is all it takes to register
 * new content; nobody edits a shared list. Each module default-exports a definition (or an array).
 *
 *   enemy types        src/ai/types/*.ts
 *   floors             src/level/floors/*.ts
 *   interactable kinds src/level/interactables/*.ts
 *   props              src/level/props/*.ts
 *   gadgets            src/player/gadgets/*.ts
 *   upgrades           src/configs/upgrades/*.ts
 *   UI screens         src/ui/screens/*.ts
 *   HUD widgets        src/ui/hud/*.ts
 *   settings           src/configs/settings/*.ts
 *   surface materials  src/level/materials/*.ts   (read by MaterialLibrary, see render/materialDefs.ts)
 *   locale namespaces  src/locales/<lang>/*.ts
 *   plugins            src/**\/*.plugin.ts
 *
 * Files whose name starts with "_" or ends with ".test.ts" / ".d.ts" are skipped by the globs,
 * and a `*.plugin.ts` file is only ever a plugin: it may live in any of these folders without
 * being taken for content.
 */
export function createRegistries(): Registries {
  const g = (modules: GlobModules): GlobModules => modules;
  return {
    enemies: new Registry<EnemyTypeDefinition>('enemy type').registerModules(
      g(import.meta.glob(['../ai/types/*.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts'], { eager: true })),
    ),
    floors: new Registry<FloorDefinition>('floor').registerModules(
      g(import.meta.glob(['../level/floors/*.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts'], { eager: true })),
    ),
    interactables: new Registry<InteractableKindDefinition>('interactable kind').registerModules(
      g(import.meta.glob(['../level/interactables/*.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts'], { eager: true })),
    ),
    props: new Registry<PropDefinition>('prop').registerModules(
      g(import.meta.glob(['../level/props/*.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts'], { eager: true })),
    ),
    gadgets: new Registry<GadgetDefinition>('gadget').registerModules(
      g(import.meta.glob(['../player/gadgets/*.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts'], { eager: true })),
    ),
    upgrades: new Registry<UpgradeDefinition>('upgrade').registerModules(
      g(import.meta.glob(['../configs/upgrades/*.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts'], { eager: true })),
    ),
    screens: new Registry<UIScreenDefinition>('UI screen').registerModules(
      g(import.meta.glob(['../ui/screens/*.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts'], { eager: true })),
    ),
    hudWidgets: new Registry<HudWidgetDefinition>('HUD widget').registerModules(
      g(import.meta.glob(['../ui/hud/*.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts'], { eager: true })),
    ),
    settings: new Registry<SettingDescriptor>('setting').registerModules(
      g(import.meta.glob(['../configs/settings/*.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts'], { eager: true })),
    ),
  };
}

/** Registers every `src/locales/<lang>/<namespace>.ts`. */
export function registerLocales(loc: Loc): void {
  loc.registerModules(import.meta.glob(['../locales/*/*.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts'], { eager: true }));
}

/** Every `*.plugin.ts` under src/, sorted by `order` then id. */
export function discoverPlugins(): GamePlugin[] {
  const registry = new Registry<GamePlugin>('plugin').registerModules(
    import.meta.glob(['../**/*.plugin.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts'], { eager: true }),
  );
  return [...registry.all()];
}
