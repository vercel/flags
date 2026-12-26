import {
  type Catalog,
  encode,
  type Params,
  type Resolver,
  readValues,
} from './catalog';

type Loaders = Record<string, () => Promise<{ default: Resolver }>>;

/** Start independent work immediately, but validate codes in route order. */
export async function resolveRoute(
  catalog: Catalog,
  loaders: Loaders,
  names: string[],
  request: Request,
) {
  let path: Promise<Params> = Promise.resolve({});
  for (const name of names) {
    const ancestors = path;
    const result = loaders[name]!().then(async ({ default: resolve }) => {
      if (catalog[name]!.resolverNeedsParent) {
        return resolve(request, readValues(catalog, await ancestors)!);
      }
      return resolve(request, {});
    });
    path = Promise.all([ancestors, result]).then(([params, value]) => ({
      ...params,
      [`=${name}`]: encode(catalog, name, value, params),
    }));
  }
  return path;
}
