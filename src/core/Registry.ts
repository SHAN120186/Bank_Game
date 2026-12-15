/**
 * Generic content registry. Content modules are discovered with `import.meta.glob(..., { eager: true })`
 * and registered through `registerModules`; nobody has to edit a shared list.
 *
 * A content module `export default`s one definition or an array of definitions.
 * Two definitions with the same id: the one with the higher `priority` wins (default 0);
 * on a tie the later registration wins and a warning is printed.
 */
export interface RegistryEntry {
  /** Unique id inside its registry. */
  readonly id: string;
  /** Tie-breaker when two modules define the same id. Higher wins. Default 0. */
  readonly priority?: number;
  /** Sort key for `all()`. Lower comes first. Default 0. */
  readonly order?: number;
}

export type GlobModules = Record<string, unknown>;

export class Registry<T extends RegistryEntry> {
  private readonly items = new Map<string, T>();
  private readonly origins = new Map<string, string>();
  private sorted: T[] | null = null;

  /** @param kind Human-readable name used in error messages, e.g. "floor". */
  constructor(readonly kind: string) {}

  /** Registers one definition. Returns true when it is now the active one for its id. */
  register(def: T, origin = 'runtime'): boolean {
    if (!def || typeof def.id !== 'string' || def.id.length === 0) {
      throw new Error(`[Registry:${this.kind}] definition from ${origin} has no string id`);
    }
    const existing = this.items.get(def.id);
    if (existing) {
      const a = existing.priority ?? 0;
      const b = def.priority ?? 0;
      if (b < a) return false;
      if (b === a) {
        console.warn(
          `[Registry:${this.kind}] duplicate id "${def.id}" (${this.origins.get(def.id)} and ${origin}); the later one wins. ` +
            'Give one of them a higher `priority` to make the choice explicit.',
        );
      }
    }
    this.items.set(def.id, def);
    this.origins.set(def.id, origin);
    this.sorted = null;
    return true;
  }

  /**
   * Registers everything found in eagerly imported glob modules. Each module's default export
   * must be a definition or an array of definitions; modules without a default export are ignored
   * (they may be helper files).
   */
  registerModules(modules: GlobModules): this {
    const paths = Object.keys(modules).sort();
    for (const path of paths) {
      const mod = modules[path] as { default?: unknown } | undefined;
      const exported = mod?.default;
      if (exported === undefined || exported === null) continue;
      const list = Array.isArray(exported) ? exported : [exported];
      for (const def of list) this.register(def as T, path);
    }
    return this;
  }

  unregister(id: string): boolean {
    this.origins.delete(id);
    this.sorted = null;
    return this.items.delete(id);
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  get(id: string): T | undefined {
    return this.items.get(id);
  }

  /** Like get() but throws a helpful error listing the known ids. */
  require(id: string): T {
    const def = this.items.get(id);
    if (!def) {
      throw new Error(`[Registry:${this.kind}] unknown id "${id}". Known: ${this.ids().join(', ') || '(none)'}`);
    }
    return def;
  }

  /** All definitions sorted by `order`, then by id. The returned array must not be mutated. */
  all(): readonly T[] {
    if (!this.sorted) {
      this.sorted = [...this.items.values()].sort(
        (a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
    }
    return this.sorted;
  }

  ids(): string[] {
    return this.all().map((d) => d.id);
  }

  get size(): number {
    return this.items.size;
  }
}
