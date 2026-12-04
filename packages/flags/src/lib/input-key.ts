/**
 * The keys of the inputs which are not plain data, by identity.
 */
const identities = new WeakMap<object, string>();
let nextId = 0;

function uniqueKey(): string {
  nextId += 1;
  return `#${nextId}`;
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * The content of plain data as a string, with sorted keys, or `undefined`
 * if the value is not plain data. Plain data is `null`, booleans, numbers,
 * bigints, strings, arrays, and objects whose prototype is
 * `Object.prototype` or `null`. Each different content gives a different string.
 */
function serialize(value: unknown, parents: Set<object>): string | undefined {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return String(value);
    case 'number':
      // NaN and Infinity are not JSON. The `#` keeps them apart from `null`.
      return Number.isFinite(value) ? String(value) : `#${String(value)}`;
    case 'bigint':
      return `#${String(value)}n`;
    case 'undefined':
      return '#undefined';
    case 'object':
      break;
    default:
      return undefined;
  }
  if (value === null) {
    return 'null';
  }
  if (parents.has(value)) {
    return undefined;
  }
  parents.add(value);
  try {
    if (Array.isArray(value)) {
      const items: string[] = [];
      for (const item of value) {
        const serialized = serialize(item, parents);
        if (serialized === undefined) {
          return undefined;
        }
        items.push(serialized);
      }
      return `[${items.join(',')}]`;
    }
    if (!isPlainObject(value)) {
      return undefined;
    }
    const entries: string[] = [];
    for (const key of Object.keys(value).sort()) {
      const item = (value as Record<string, unknown>)[key];
      // As in JSON, a property whose value is `undefined` is left out
      if (item === undefined) {
        continue;
      }
      const serialized = serialize(item, parents);
      if (serialized === undefined) {
        return undefined;
      }
      entries.push(`${JSON.stringify(key)}:${serialized}`);
    }
    return `{${entries.join(',')}}`;
  } finally {
    parents.delete(value);
  }
}

/**
 * The key of the input of a call in the caches of a request.
 *
 * - Two inputs with the same plain data have the same key, also when they
 *   are different objects, e.g. `{ slug }` of two calls.
 * - Other inputs, e.g. which contain a class instance or a function, are
 *   compared by identity.
 *
 * @internal
 */
export function inputKey(input: unknown): string {
  if (input === undefined) {
    return '';
  }
  const serialized = serialize(input, new Set());
  if (serialized !== undefined) {
    return serialized;
  }
  if (
    (typeof input === 'object' && input !== null) ||
    typeof input === 'function'
  ) {
    let key = identities.get(input);
    if (!key) {
      key = uniqueKey();
      identities.set(input, key);
    }
    return key;
  }
  // A symbol: not cached
  return uniqueKey();
}
