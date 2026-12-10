/**
 * The types of the values of flags. The names are the names of JSON, as in
 * JSON Schema, so that each language has the same types:
 *
 * - `boolean`, `string`, `number`: a JSON boolean, string or number.
 * - `object`: a JSON object, e.g. `{ "color": "red" }`. Not an array, and
 *   not `null`.
 * - `json`: any JSON value: `null`, a boolean, a number, a string, an array
 *   or an object, e.g. for `number | null` or for a list.
 *
 * A provider evaluates `object` and `json` flags with
 * `resolveObjectEvaluation` of OpenFeature.
 */
export type FlagType = 'boolean' | 'string' | 'number' | 'object' | 'json';

/** The types of flags, in the order of the messages */
export const FLAG_TYPES: readonly FlagType[] = [
  'boolean',
  'string',
  'number',
  'object',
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

/**
 * A JSON object. The value of a flag of the type `object`.
 */
export type JsonObject = { readonly [key: string]: Json };

function isPlainObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The narrowest type of a value: `object` for an object, `json` for `null`
 * and an array.
 */
export function typeOfValue(value: unknown): FlagType {
  switch (typeof value) {
    case 'boolean':
    case 'string':
    case 'number':
      return typeof value as FlagType;
    default:
      return isPlainObject(value) ? 'object' : 'json';
  }
}

/**
 * Whether a value has a type of flags. Each JSON value has the type `json`.
 * The check is shallow: the items of an array and the values of an object
 * are not checked.
 */
export function hasFlagType(value: unknown, type: FlagType): boolean {
  switch (type) {
    case 'json':
      return (
        value === null ||
        typeof value === 'boolean' ||
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'object'
      );
    case 'object':
      return isPlainObject(value);
    default:
      return typeof value === type;
  }
}
