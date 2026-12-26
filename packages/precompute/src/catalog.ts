export const prefix = 'flg~1~';
export type Values = Record<string, unknown>;
export type Params = Record<string, string>;
export type Group = {
  parents: string[];
  entries: string[];
  // Only dependent groups need an index of valid child codes by parent path.
  byParent?: Record<string, number[]>;
  resolverNeedsParent: boolean;
};
export type Catalog = Record<string, Group>;
export type Routes = Record<string, string[]>;
export type Resolver = (request: Request, parent: Values) => unknown;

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

export function parentKey(parents: string[], params: Params) {
  return parents.map((name) => params[`=${name}`]).join('/');
}

export function indexes(group: Group, params: Params) {
  if (!group.byParent) {
    return group.entries.keys();
  }
  const allowed = group.byParent[parentKey(group.parents, params)];
  if (!Array.isArray(allowed)) {
    throw new Error(
      `precompute: Expected valid parent params for ${group.parents.join(', ')} in generateStaticParams`,
    );
  }
  return allowed;
}

function allowed(group: Group, index: number, params: Params) {
  if (!group.byParent) {
    return true;
  }
  const ids = group.byParent[parentKey(group.parents, params)];
  return Array.isArray(ids) && ids.includes(index);
}

export function encode(
  catalog: Catalog,
  name: string,
  value: unknown,
  params: Params = {},
) {
  const group = catalog[name]!;
  const index = group.entries.indexOf(serialize(value));
  if (index < 0) {
    throw new Error(
      `precompute: ${name} returned a variant missing from variants()`,
    );
  }
  if (!allowed(group, index, params)) {
    throw new Error(
      `precompute: ${name} returned a variant that is invalid for the selected parent values`,
    );
  }
  return code(index);
}

export function decode(
  catalog: Catalog,
  name: string,
  value: unknown,
  params: Params = {},
) {
  if (typeof value !== 'string' || !Object.hasOwn(catalog, name)) {
    return;
  }
  const index = Number.parseInt(value.slice(prefix.length), 36);
  const group = catalog[name]!;
  const entry = group.entries[index];
  if (entry && code(index) === value && allowed(group, index, params)) {
    return JSON.parse(entry) as Values;
  }
}

// The params may arrive in any property order. Validate against the whole path.
export function readValues(
  catalog: Catalog,
  params: Params,
): Values | undefined {
  const values: Values[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (!key.startsWith('=')) {
      continue;
    }
    const variant = decode(catalog, key.slice(1), value, params);
    if (!variant) {
      return;
    }
    values.push(variant);
  }
  return Object.fromEntries(values.flatMap((value) => Object.entries(value)));
}
