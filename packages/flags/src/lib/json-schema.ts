/**
 * A small subset of JSON Schema for the values of `json` flags. The SDK
 * checks each value with it, and the declaration files of flags files get
 * the TypeScript type from it.
 *
 * The keywords: `type`, `enum`, `const`, `items`, `properties`, `required`,
 * `additionalProperties`, `anyOf` and `description`. Each other keyword is
 * an error, so that a schema never looks stricter than the check is.
 *
 * In one schema, all keywords apply, as in JSON Schema.
 */
import type { Json } from './flag-type';
import { jsonEqual } from './json-equal';

/** The names of the types of JSON Schema */
export type JsonSchemaType =
  | 'null'
  | 'boolean'
  | 'number'
  | 'integer'
  | 'string'
  | 'array'
  | 'object';

/**
 * A schema of the subset of JSON Schema which the SDK supports, for the
 * values of a `json` flag.
 *
 * @example
 * ```ts
 * const schema: JsonSchema = { type: 'array', items: { type: 'string' } };
 * ```
 */
export interface JsonSchema {
  readonly type?: JsonSchemaType | readonly JsonSchemaType[];
  readonly enum?: readonly Json[];
  readonly const?: Json;
  readonly items?: JsonSchema;
  readonly properties?: { readonly [key: string]: JsonSchema };
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean | JsonSchema;
  readonly anyOf?: readonly JsonSchema[];
  readonly description?: string;
}

const TYPES: readonly JsonSchemaType[] = [
  'null',
  'boolean',
  'number',
  'integer',
  'string',
  'array',
  'object',
];

const KEYWORDS = [
  'type',
  'enum',
  'const',
  'items',
  'properties',
  'required',
  'additionalProperties',
  'anyOf',
  'description',
];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The path of a part of a schema or a value, e.g. `.items` or `[0]` */
function child(path: string, key: string | number): string {
  if (typeof key === 'number') {
    return `${path}[${key}]`;
  }
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)
    ? `${path}.${key}`
    : `${path}[${JSON.stringify(key)}]`;
}

function where(path: string): string {
  return path === '' ? 'the schema' : `the schema at ${path}`;
}

/**
 * The problems of a schema: an empty list for a valid schema. Each problem
 * names its path in the schema, e.g. `the schema at .items: …`.
 */
export function schemaProblems(schema: unknown, path = ''): string[] {
  if (!isObject(schema)) {
    return [
      `${where(path)} must be an object, e.g. { type: "array", items: { type: "string" } }.`,
    ];
  }
  const problems: string[] = [];
  for (const key of Object.keys(schema)) {
    if (!KEYWORDS.includes(key)) {
      problems.push(
        `${where(path)} has the keyword "${key}", which the Flags SDK does not support. Use ${KEYWORDS.map((keyword) => `"${keyword}"`).join(', ')}.`,
      );
    }
  }
  const { type } = schema;
  if (type !== undefined) {
    const types = Array.isArray(type) ? type : [type];
    if (
      types.length === 0 ||
      !types.every((item) => TYPES.includes(item as JsonSchemaType))
    ) {
      problems.push(
        `"type" of ${where(path)} must be ${TYPES.map((item) => `"${item}"`).join(', ')}, or an array of them.`,
      );
    }
  }
  if (
    schema.enum !== undefined &&
    (!Array.isArray(schema.enum) || schema.enum.length === 0)
  ) {
    problems.push(`"enum" of ${where(path)} must be an array with values.`);
  }
  if (schema.items !== undefined) {
    problems.push(...schemaProblems(schema.items, child(path, 'items')));
  }
  if (schema.properties !== undefined) {
    if (isObject(schema.properties)) {
      for (const [key, value] of Object.entries(schema.properties)) {
        problems.push(
          ...schemaProblems(value, child(child(path, 'properties'), key)),
        );
      }
    } else {
      problems.push(`"properties" of ${where(path)} must be an object.`);
    }
  }
  if (
    schema.required !== undefined &&
    !(
      Array.isArray(schema.required) &&
      schema.required.every((item) => typeof item === 'string')
    )
  ) {
    problems.push(`"required" of ${where(path)} must be an array of strings.`);
  }
  if (
    schema.additionalProperties !== undefined &&
    typeof schema.additionalProperties !== 'boolean'
  ) {
    problems.push(
      ...schemaProblems(
        schema.additionalProperties,
        child(path, 'additionalProperties'),
      ),
    );
  }
  if (schema.anyOf !== undefined) {
    if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
      schema.anyOf.forEach((item, index) => {
        problems.push(
          ...schemaProblems(item, child(child(path, 'anyOf'), index)),
        );
      });
    } else {
      problems.push(`"anyOf" of ${where(path)} must be an array of schemas.`);
    }
  }
  if (
    schema.description !== undefined &&
    typeof schema.description !== 'string'
  ) {
    problems.push(`"description" of ${where(path)} must be a string.`);
  }
  return problems;
}

/** Whether a value has a type of JSON Schema */
function hasType(value: unknown, type: JsonSchemaType): boolean {
  switch (type) {
    case 'null':
      return value === null;
    case 'integer':
      return Number.isInteger(value);
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isObject(value);
    default:
      return typeof value === type;
  }
}

function at(path: string): string {
  return path === '' ? '' : ` at ${path}`;
}

/**
 * Checks a value with a valid schema: `undefined` if it fits, else the
 * first problem, e.g. `the value at [1] must be a string`.
 */
export function validateWithSchema(
  schema: JsonSchema,
  value: unknown,
  path = '',
): string | undefined {
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => hasType(value, type))) {
      return `the value${at(path)} must be ${types.join(' or ')}, but it is ${JSON.stringify(value)}`;
    }
  }
  if (
    schema.enum !== undefined &&
    !schema.enum.some((item) => jsonEqual(item, value))
  ) {
    return `the value${at(path)} must be one of ${JSON.stringify(schema.enum)}, but it is ${JSON.stringify(value)}`;
  }
  if (schema.const !== undefined && !jsonEqual(schema.const, value)) {
    return `the value${at(path)} must be ${JSON.stringify(schema.const)}, but it is ${JSON.stringify(value)}`;
  }
  if (schema.items !== undefined && Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const problem = validateWithSchema(
        schema.items,
        item,
        child(path, index),
      );
      if (problem) {
        return problem;
      }
    }
  }
  if (isObject(value)) {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) {
        return `the value${at(path)} must have the property ${JSON.stringify(key)}`;
      }
    }
    const properties = schema.properties ?? {};
    for (const [key, item] of Object.entries(value)) {
      const propertySchema = Object.hasOwn(properties, key)
        ? properties[key]
        : undefined;
      let problem: string | undefined;
      if (propertySchema) {
        problem = validateWithSchema(propertySchema, item, child(path, key));
      } else if (schema.additionalProperties === false) {
        problem = `the value${at(path)} must not have the property ${JSON.stringify(key)}`;
      } else if (typeof schema.additionalProperties === 'object') {
        problem = validateWithSchema(
          schema.additionalProperties,
          item,
          child(path, key),
        );
      }
      if (problem) {
        return problem;
      }
    }
  }
  if (schema.anyOf !== undefined) {
    const problems = schema.anyOf.map((item) =>
      validateWithSchema(item, value, path),
    );
    if (problems.every((problem) => problem !== undefined)) {
      return problems[0];
    }
  }
  return undefined;
}

/**
 * The TypeScript type of exactly one JSON value, e.g. `"express"`, `null`,
 * `readonly [1, 2]` or `{ readonly "color": "red" }`.
 */
export function literalTypeOf(value: unknown): string {
  if (Array.isArray(value)) {
    return `readonly [${value.map(literalTypeOf).join(', ')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).map(
      ([key, item]) =>
        `readonly ${JSON.stringify(key)}: ${literalTypeOf(item)}`,
    );
    return entries.length === 0 ? '{}' : `{ ${entries.join('; ')} }`;
  }
  return JSON.stringify(value);
}

/** A union of types, without duplicates */
function union(types: readonly string[]): string {
  return [...new Set(types)].join(' | ');
}

/**
 * A type for the items of an array type, in parentheses if necessary: a
 * union, e.g. `readonly (A | B)[]`, or a type with `readonly`, e.g.
 * `readonly (readonly string[])[]`, because `readonly readonly string[][]`
 * is not valid TypeScript.
 */
function grouped(type: string): string {
  if (type.includes(' | ') || type.startsWith('readonly ')) {
    return `(${type})`;
  }
  return type;
}

/** The TypeScript type of the values of one type of JSON Schema */
function typeOfType(
  schema: JsonSchema,
  type: JsonSchemaType,
  json: string,
): string {
  switch (type) {
    case 'null':
      return 'null';
    case 'integer':
      return 'number';
    case 'array':
      return `readonly ${grouped(schema.items ? schemaToTypeScript(schema.items, json) : json)}[]`;
    case 'object':
      return objectType(schema, json);
    default:
      return type;
  }
}

function objectType(schema: JsonSchema, json: string): string {
  const required = new Set(schema.required ?? []);
  const properties = Object.entries(schema.properties ?? {}).map(
    ([key, item]) => ({
      key,
      optional: !required.has(key),
      type: schemaToTypeScript(item, json),
    }),
  );
  const entries = properties.map(
    ({ key, optional, type }) =>
      `readonly ${JSON.stringify(key)}${optional ? '?' : ''}: ${type}`,
  );
  const { additionalProperties } = schema;
  let rest: string | undefined;
  if (typeof additionalProperties === 'object') {
    rest = schemaToTypeScript(additionalProperties, json);
  } else if (additionalProperties === undefined && entries.length === 0) {
    // An object without properties can have any properties
    rest = json;
  }
  if (rest !== undefined) {
    // The index signature covers the types of the properties too, as
    // TypeScript requires
    const covered = [
      rest,
      ...properties.map(({ type }) => type),
      ...(properties.some(({ optional }) => optional) ? ['undefined'] : []),
    ];
    entries.push(`readonly [key: string]: ${union(covered)}`);
  }
  return entries.length === 0 ? '{}' : `{ ${entries.join('; ')} }`;
}

/**
 * The TypeScript type of the values of a schema. A schema with `enum` or
 * `const` gives the union of its values; one with `anyOf` the union of its
 * schemas; one with `type` the types; else `json`, the name of the type of
 * any JSON value in the declaration file. The type is never narrower than
 * the check: each value which the check accepts has the type.
 */
export function schemaToTypeScript(schema: JsonSchema, json = 'Json'): string {
  if (schema.enum !== undefined) {
    return union(schema.enum.map(literalTypeOf));
  }
  if (schema.const !== undefined) {
    return literalTypeOf(schema.const);
  }
  if (schema.anyOf !== undefined) {
    return union(schema.anyOf.map((item) => schemaToTypeScript(item, json)));
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    return union(types.map((type) => typeOfType(schema, type, json)));
  }
  // Without "type", "items" and "properties" check only arrays and objects,
  // and the value can be any JSON value
  return json;
}
