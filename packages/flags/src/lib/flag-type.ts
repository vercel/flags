/**
 * The types of the values of flags. The names are the names of JSON, as in
 * JSON Schema, so that each language has the same types:
 *
 * - `boolean`, `string`, `number`: a JSON boolean, string or number.
 * - `json`: any JSON value: `null`, a boolean, a number, a string, an array
 *   or an object, e.g. for an object, a list or `number | null`.
 *
 * A provider evaluates `json` flags with `resolveObjectEvaluation` of
 * OpenFeature, which resolves any JSON value.
 *
 * `json` is the type "structure" of OpenFeature, whose spec does not say
 * which values a structure can be. An object or an array works with the
 * SDKs of each language. `null` or a primitive as the value itself works
 * in JavaScript, Go and Java, but not in Python, whose providers return
 * only a dict or a list.
 */
export type FlagType = 'boolean' | 'string' | 'number' | 'json';

/** The types of flags, in the order of the messages */
export const FLAG_TYPES: readonly FlagType[] = [
  'boolean',
  'string',
  'number',
  'json',
];

/** Whether a value is the name of a type of flags */
export function isFlagType(value: unknown): value is FlagType {
  return (FLAG_TYPES as readonly unknown[]).includes(value);
}

/**
 * A JSON value. The value of a flag of the type `json`.
 */
export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

/** Whether a value is an object, but not an array and not `null` */
export function isPlainObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The narrowest type of a value: `json` for an object, an array and `null`.
 */
export function typeOfValue(value: unknown): FlagType {
  switch (typeof value) {
    case 'boolean':
    case 'string':
    case 'number':
      return typeof value as FlagType;
    default:
      return 'json';
  }
}

/**
 * Whether a value has a type of flags. Each JSON value has the type `json`.
 * The check is shallow: the items of an array and the values of an object
 * are not checked.
 */
export function hasFlagType(value: unknown, type: FlagType): boolean {
  if (type === 'json') {
    return (
      value === null ||
      typeof value === 'boolean' ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'object'
    );
  }
  return typeof value === type;
}
