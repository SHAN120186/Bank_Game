import type * as THREE from 'three';
import { Registry, type RegistryEntry } from '../core/Registry';
import type { MaterialLibrary } from './materials';

/**
 * A surface material that floors and props can name by id (FloorDefinition.surfaces, WallDef.material,
 * PropBuilder.box(...)). One file per material (or an array per file) in `src/level/materials/`,
 * default-exporting MaterialDefinition(s):
 *
 *   // src/level/materials/vault.ts
 *   export default [
 *     { id: 'vaultSteel', uvScale: 2, create: () => new THREE.MeshStandardMaterial({ color: 0x8a949c, metalness: 0.8, roughness: 0.35 }) },
 *   ] satisfies MaterialDefinition[];
 *
 * Every MaterialLibrary registers them in its constructor, so the game and headless tests see the
 * same set. A definition that reuses a built-in id replaces the built-in look.
 */
export interface MaterialDefinition extends RegistryEntry {
  readonly id: string;
  /** Builds the material on first use. `library` gives access to the shared procedural textures. */
  create(library: MaterialLibrary): THREE.Material;
  /** Metres per texture repeat for world-space UVs; 0 (default) = no generated UVs. */
  uvScale?: number;
  /** Default: the material's own `transparent` flag. */
  transparent?: boolean;
  /** True for glowing / unlit decals that must draw after the lit transparent ones. */
  unlit?: boolean;
}

let registry: Registry<MaterialDefinition> | null = null;

/** Every material definition found under src/level/materials/ (discovered once). */
export function materialDefinitions(): Registry<MaterialDefinition> {
  if (!registry) {
    registry = new Registry<MaterialDefinition>('material').registerModules(
      import.meta.glob(['../level/materials/*.ts', '!**/_*.ts', '!**/*.test.ts', '!**/*.d.ts', '!**/*.plugin.ts'], { eager: true }),
    );
  }
  return registry;
}
