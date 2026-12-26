type Option<T> = { readonly value: T };

export interface Item<T, V extends T = T> {
  (request: Request): T | Promise<T>;
  readonly options: readonly Option<V>[];
}

interface Definition<T> {
  readonly options: readonly T[];
  resolve(context: { request: Request }): T | Promise<T>;
}

// Use only the public function shape. No import of flags, even in emitted types.
interface FlagMetadata {
  readonly key: string;
  readonly type?: string;
  readonly options?: readonly Option<unknown>[];
  details: (...args: never[]) => unknown;
}

// Only functions callable with a request alone can be used directly.
export type Entry =
  | Item<unknown>
  | (FlagMetadata & ((request: Request) => unknown));
export type Value<F extends { options?: readonly Option<unknown>[] }> =
  NonNullable<F['options']>[number]['value'];

// details() exposes the typed input/context union without the legacy overloads.
// Strip the request overload and supply the live request at resolution time.
type BoundOptions<O> = O extends undefined | { headers: unknown }
  ? never
  : Omit<O, 'request'>;
type FlagLike = FlagMetadata & ((options: any) => unknown);

function flagOptions(flag: FlagMetadata) {
  if (flag.options?.length) {
    return flag.options;
  }
  if (flag.type && flag.type !== 'boolean') {
    throw new Error(`Flag "${flag.key}" must declare options for precompute`);
  }
  return [{ value: false }, { value: true }];
}

export function item<const T, const O extends readonly T[] = readonly T[]>(
  definition: Definition<T> & { options: O },
): Item<T, O[number]>;
export function item<F extends FlagLike>(
  flag: F,
  options: BoundOptions<Parameters<F['details']>[0]>,
): Item<Value<F>>;
export function item(
  definition: Definition<unknown> | FlagLike,
  options?: object,
): Item<unknown> {
  if (typeof definition === 'function') {
    return Object.assign(
      (request: Request) => definition({ ...options, request }),
      { options: flagOptions(definition) },
    );
  }
  return Object.assign((request: Request) => definition.resolve({ request }), {
    options: definition.options.map((value) => ({ value })),
  });
}

// JSON object keys need not arrive from a provider in declaration order.
function key(value: unknown): string {
  return JSON.stringify(value, (_name, v) => {
    if (
      v === undefined ||
      typeof v === 'symbol' ||
      typeof v === 'function' ||
      (typeof v === 'number' && !Number.isFinite(v))
    ) {
      throw new TypeError('Precomputed options must be finite JSON values');
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, v[k]]),
      );
    }
    return v;
  });
}

export function prepare(name: string, definition: Entry) {
  const domain =
    'key' in definition ? flagOptions(definition) : definition.options;
  const options = domain.map((option) => option.value);
  const indexes = new Map(options.map((value, i) => [key(value), i]));
  if (!options.length || indexes.size !== options.length) {
    throw new Error(
      `Precomputed item "${name}" needs nonempty, distinct options`,
    );
  }
  return {
    name,
    options,
    indexOf(value: unknown) {
      return indexes.get(key(value));
    },
    async index(request: Request) {
      const index = indexes.get(key(await definition(request)));
      if (index === undefined) {
        throw new Error(`Unlisted value for precomputed item "${name}"`);
      }
      return index;
    },
  };
}
