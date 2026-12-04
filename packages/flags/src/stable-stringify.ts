/**
 * The JSON of plain data with the keys of each object in sorted order, so
 * that `{ a: 1, b: 2 }` and `{ b: 2, a: 1 }` give the same string. Only for
 * plain data: primitives, arrays and plain objects without cycles. Keys with
 * the value `undefined` are left out, as `JSON.stringify` does.
 *
 * @internal
 */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    // JSON.stringify writes `null` for `undefined` in an array
    return `[${value.map((item) => (item === undefined ? 'null' : stableStringify(item))).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.keys(value)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map(
        (key) =>
          `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`,
      );
    return `{${entries.join(',')}}`;
  }
  if (value === undefined) {
    // Only for the top level: the input of a step can be undefined
    return 'undefined';
  }
  return JSON.stringify(value);
}
