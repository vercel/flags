import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  type JsonSchema,
  schemaProblems,
  schemaToTypeScript,
  validateWithSchema,
} from './json-schema';

describe('schemaProblems', () => {
  it('accepts the keywords of the subset', () => {
    expect(
      schemaProblems({
        type: ['object', 'null'],
        description: 'A plan',
        properties: {
          name: { enum: ['pro', 'team'] },
          seats: { type: 'integer' },
          tags: { type: 'array', items: { type: 'string' } },
          kind: { const: 'plan' },
        },
        required: ['name'],
        additionalProperties: false,
      }),
    ).toEqual([]);
  });

  it('names each problem with its path', () => {
    expect(
      schemaProblems({
        type: 'list',
        items: { type: 'string', minLength: 1 },
        properties: { 'a b': { format: 'email' } },
        anyOf: [],
        required: [1],
      }),
    ).toEqual([
      '"type" of the schema must be "null", "boolean", "number", "integer", "string", "array", "object", or an array of them.',
      'the schema at .items has the keyword "minLength", which the Flags SDK does not support. Use "type", "enum", "const", "items", "properties", "required", "additionalProperties", "anyOf", "description".',
      'the schema at .properties["a b"] has the keyword "format", which the Flags SDK does not support. Use "type", "enum", "const", "items", "properties", "required", "additionalProperties", "anyOf", "description".',
      '"required" of the schema must be an array of strings.',
      '"anyOf" of the schema must be an array of schemas.',
    ]);
    expect(schemaProblems('string')).toEqual([
      'the schema must be an object, e.g. { type: "array", items: { type: "string" } }.',
    ]);
  });
});

describe('validateWithSchema', () => {
  const teamIds: JsonSchema = { type: 'array', items: { type: 'string' } };

  it('checks types, items and the path of a problem', () => {
    expect(validateWithSchema(teamIds, ['a', 'b'])).toBeUndefined();
    expect(validateWithSchema(teamIds, ['a', 1])).toBe(
      'the value at [1] must be string, but it is 1',
    );
    expect(validateWithSchema(teamIds, 'a')).toBe(
      'the value must be array, but it is "a"',
    );
    expect(validateWithSchema({ type: 'integer' }, 1.5)).toBe(
      'the value must be integer, but it is 1.5',
    );
    expect(validateWithSchema({ type: ['number', 'null'] }, null)).toBe(
      undefined,
    );
  });

  it('checks enum and const, also objects with keys in any order', () => {
    const tier: JsonSchema = { enum: ['base', 'standard', null] };
    expect(validateWithSchema(tier, null)).toBeUndefined();
    expect(validateWithSchema(tier, 'premium')).toBe(
      'the value must be one of ["base","standard",null], but it is "premium"',
    );
    expect(
      validateWithSchema({ const: { a: 1, b: 2 } }, { b: 2, a: 1 }),
    ).toBeUndefined();
  });

  it('checks the properties of objects', () => {
    const plan: JsonSchema = {
      type: 'object',
      properties: { name: { type: 'string' }, seats: { type: 'number' } },
      required: ['name'],
      additionalProperties: false,
    };
    expect(validateWithSchema(plan, { name: 'pro', seats: 3 })).toBe(undefined);
    expect(validateWithSchema(plan, { seats: 3 })).toBe(
      'the value must have the property "name"',
    );
    expect(validateWithSchema(plan, { name: 1 })).toBe(
      'the value at .name must be string, but it is 1',
    );
    expect(validateWithSchema(plan, { name: 'pro', extra: true })).toBe(
      'the value must not have the property "extra"',
    );
    expect(
      validateWithSchema(
        { type: 'object', additionalProperties: { type: 'number' } },
        { a: 1, b: 'x' },
      ),
    ).toBe('the value at .b must be number, but it is "x"');
  });

  it('needs one schema of anyOf to fit', () => {
    const schema: JsonSchema = {
      anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'number' } }],
    };
    expect(validateWithSchema(schema, 'a')).toBeUndefined();
    expect(validateWithSchema(schema, [1, 2])).toBeUndefined();
    expect(validateWithSchema(schema, true)).toBe(
      'the value must be string, but it is true',
    );
  });
});

/** The errors of a type of TypeScript, from a program in memory */
function typeErrors(type: string): string[] {
  const fileName = '/type.ts';
  const text = `export type T = ${type};`;
  const options: ts.CompilerOptions = {
    noEmit: true,
    noLib: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
  };
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile;
  host.getSourceFile = (name, version, ...rest) =>
    name === fileName
      ? ts.createSourceFile(name, text, version)
      : getSourceFile.call(host, name, version, ...rest);
  host.fileExists = (name) => name === fileName;
  const program = ts.createProgram([fileName], options, host);
  const file = program.getSourceFile(fileName);
  return [
    ...program.getSyntacticDiagnostics(file),
    ...program.getSemanticDiagnostics(file),
  ]
    .filter(
      (diagnostic) =>
        // Without a lib, the global types are missing
        !ts
          .flattenDiagnosticMessageText(diagnostic.messageText, '\n')
          .startsWith('Cannot find global type'),
    )
    .map((diagnostic) =>
      ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    );
}

describe('schemaToTypeScript', () => {
  it('puts arrays and unions in an array type in parentheses', () => {
    const cases: [JsonSchema, string][] = [
      [
        { type: 'array', items: { type: 'array', items: { type: 'string' } } },
        'readonly (readonly string[])[]',
      ],
      [
        { type: 'array', items: { const: [1, 2] } },
        'readonly (readonly [1, 2])[]',
      ],
      [
        { type: 'array', items: { enum: [[1], null] } },
        'readonly (readonly [1] | null)[]',
      ],
      [
        {
          type: 'array',
          items: {
            type: 'array',
            items: { type: 'array', items: { type: ['string', 'null'] } },
          },
        },
        'readonly (readonly (readonly (string | null)[])[])[]',
      ],
    ];
    for (const [schema, type] of cases) {
      expect(schemaToTypeScript(schema)).toBe(type);
      expect(typeErrors(type)).toEqual([]);
    }
    // The check of the test finds the error of the bug
    expect(typeErrors('readonly readonly string[][]')).toEqual([
      "'readonly' type modifier is only permitted on array and tuple literal types.",
    ]);
  });

  it('gives the TypeScript type of the values', () => {
    expect(
      schemaToTypeScript({ type: 'array', items: { type: 'string' } }),
    ).toBe('readonly string[]');
    expect(schemaToTypeScript({ enum: ['base', 'standard', null] })).toBe(
      '"base" | "standard" | null',
    );
    expect(schemaToTypeScript({ type: ['integer', 'null'] })).toBe(
      'number | null',
    );
    expect(
      schemaToTypeScript({
        type: 'array',
        items: { type: ['string', 'number'] },
      }),
    ).toBe('readonly (string | number)[]');
    expect(
      schemaToTypeScript({
        type: 'object',
        properties: { name: { type: 'string' }, 'a-b': { const: 1 } },
        required: ['name'],
        additionalProperties: false,
      }),
    ).toBe('{ readonly "name": string; readonly "a-b"?: 1 }');
    expect(
      schemaToTypeScript({
        type: 'object',
        properties: { name: { type: 'string' } },
        additionalProperties: { type: 'number' },
      }),
    ).toBe(
      '{ readonly "name"?: string; readonly [key: string]: number | string | undefined }',
    );
    expect(schemaToTypeScript({ type: 'object' })).toBe(
      '{ readonly [key: string]: Json }',
    );
    expect(schemaToTypeScript({ type: 'array' }, 'J')).toBe('readonly J[]');
    // Without "type", "items" checks only arrays: any JSON value fits
    expect(schemaToTypeScript({ items: { type: 'string' } })).toBe('Json');
    expect(
      schemaToTypeScript({ anyOf: [{ type: 'string' }, { const: null }] }),
    ).toBe('string | null');
  });
});
