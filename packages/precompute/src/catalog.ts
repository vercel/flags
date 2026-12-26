export const prefix = 'flg~1~';
export type Catalog = Record<string, string[]>;
export type Routes = Record<string, string[]>;
export type Resolver = (request: Request) => unknown;

function normalize(value: unknown): unknown {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    Number.isFinite(value)
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return Array.from(value, normalize);
  }
  if (
    value &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, v]) => [key, normalize(v)]),
    );
  }
  throw new Error('precompute: Use only plain JSON values in variants');
}

export function serialize(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('precompute: Each variant must be a JSON object');
  }
  return JSON.stringify(normalize(value));
}

export function catalogFor(name: string, values: unknown): string[] {
  if (!Array.isArray(values) || !values.length) {
    throw new Error(
      `precompute: ${name}.variants() must return a non-empty array`,
    );
  }
  const entries = Array.from(values, serialize);
  if (new Set(entries).size !== entries.length) {
    throw new Error(`precompute: Duplicate variant in ${name}`);
  }
  return entries;
}

export function code(index: number) {
  return prefix + index.toString(36);
}

export function encode(catalog: Catalog, name: string, value: unknown) {
  const index = catalog[name]!.indexOf(serialize(value));
  if (index < 0) {
    throw new Error(
      `precompute: ${name} returned a variant missing from variants()`,
    );
  }
  return code(index);
}

export function decode(catalog: Catalog, name: string, value: unknown) {
  if (typeof value !== 'string' || !Object.hasOwn(catalog, name)) {
    return;
  }
  const index = Number.parseInt(value.slice(prefix.length), 36);
  const entry = catalog[name]![index];
  if (entry && code(index) === value) {
    return JSON.parse(entry) as Record<string, unknown>;
  }
}

export function validateRoutes(
  routes: Routes,
  catalog: Catalog,
  maxVariants: number,
) {
  for (const [path, template] of Object.entries(routes)) {
    let count = 1;
    const owners = new Map<string, string>();
    for (const part of template) {
      if (!part.startsWith('[=')) {
        continue;
      }
      const name = part.slice(2, -1);
      const entries = catalog[name]!;
      count *= entries.length;
      for (const entry of entries) {
        for (const key of Object.keys(JSON.parse(entry))) {
          const owner = owners.get(key);
          if (owner && owner !== name) {
            throw new Error(
              `precompute: ${path}: "${key}" belongs to both ${owner} and ${name}`,
            );
          }
          owners.set(key, name);
        }
      }
    }
    if (count > maxVariants) {
      throw new Error(
        `precompute: ${path} has ${count} variants (limit: ${maxVariants}). Reduce variants() or set maxVariants.`,
      );
    }
  }
}
