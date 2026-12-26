import {
  type Catalog,
  catalogFor,
  code,
  type Group,
  indexes,
  type Params,
  parentKey,
  readValues,
  type Values,
} from './catalog';

export interface Definition {
  parents: string[];
  variants: (parent: Values) => unknown;
  resolverNeedsParent: boolean;
}

// Walk only valid prefixes, and only when a declaration needs their values.
// Independent groups use a single table and a multiplication instead.
function* assignments(
  catalog: Catalog,
  parents: string[],
  params: Params = {},
  depth = 0,
): Generator<Params> {
  const name = parents[depth];
  if (!name) {
    yield params;
    return;
  }
  for (const index of indexes(catalog[name]!, params)) {
    yield* assignments(
      catalog,
      parents,
      { ...params, [`=${name}`]: code(index) },
      depth + 1,
    );
  }
}

export async function buildCatalog(
  definitions: Map<string, Definition>,
  maxVariants: number,
) {
  const catalog: Catalog = Object.create(null);
  const counts = new Map<string, number>();
  const owners = new Map<string, Map<string, string>>();
  for (const [
    name,
    { parents, variants, resolverNeedsParent },
  ] of definitions) {
    const parent = parents.at(-1);
    const group: Group = { parents, entries: [], resolverNeedsParent };
    const checkLimit = (count: number) => {
      if (count > maxVariants) {
        throw new Error(
          `precompute: [=${name}] exceeds the limit of ${maxVariants} variants including its parents. Reduce variants() or set maxVariants.`,
        );
      }
    };
    let count = 0;
    if (parent && variants.length > 0) {
      const byParent: Record<string, number[]> = Object.create(null);
      const ids = new Map<string, number>();
      for (const params of assignments(catalog, parents)) {
        const values = readValues(catalog, params)!;
        const entries = catalogFor(name, await variants(values));
        count += entries.length;
        checkLimit(count);
        byParent[parentKey(parents, params)] = entries.map((entry) => {
          let id = ids.get(entry);
          if (id === undefined) {
            id = group.entries.length;
            group.entries.push(entry);
            ids.set(entry, id);
          }
          return id;
        });
      }
      group.byParent = byParent;
    } else {
      group.entries = catalogFor(name, await variants({}));
      count = (parent ? counts.get(parent)! : 1) * group.entries.length;
      checkLimit(count);
    }

    const fields = new Map(parent ? owners.get(parent) : undefined);
    for (const entry of group.entries) {
      for (const key of Object.keys(JSON.parse(entry))) {
        const owner = fields.get(key);
        if (owner && owner !== name) {
          throw new Error(
            `precompute: "${key}" belongs to both ${owner} and ${name}`,
          );
        }
        fields.set(key, name);
      }
    }
    owners.set(name, fields);
    counts.set(name, count);
    catalog[name] = group;
  }
  return catalog;
}
