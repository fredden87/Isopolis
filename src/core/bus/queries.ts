/**
 * Read-only query interfaces between slices. A slice declares its query interface in
 * contracts.ts (`defineQuery<PowerQueries>('power')`), provides the implementation in
 * registerSim, and other slices resolve it lazily: `sim.queries.get(PowerQ).isPowered(i)`.
 */
export interface QueryDef<T> {
  readonly key: string;
  readonly _api?: T;
}

export function defineQuery<T>(key: string): QueryDef<T> {
  return { key };
}

export class QueryRegistry {
  private impls = new Map<string, unknown>();

  provide<T>(def: QueryDef<T>, impl: T): void {
    this.impls.set(def.key, impl);
  }

  /** Resolves a query interface. Throws when no slice provides it. */
  get<T>(def: QueryDef<T>): T {
    const impl = this.impls.get(def.key);
    if (impl === undefined) throw new Error(`No provider for query "${def.key}"`);
    return impl as T;
  }

  /** Resolves a query interface, or undefined when the providing slice is not registered. */
  tryGet<T>(def: QueryDef<T>): T | undefined {
    return this.impls.get(def.key) as T | undefined;
  }

  has(def: QueryDef<unknown>): boolean {
    return this.impls.has(def.key);
  }
}

/** Read models: small serializable views a slice publishes for the client UI. */
export interface ModelDef<T> {
  readonly key: string;
  readonly _value?: T;
}
export function defineModel<T>(key: string): ModelDef<T> {
  return { key };
}
