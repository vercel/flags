import { describe, expect, it } from 'vitest';
import { formatDiagnostic } from './compile';
import {
  DiagnosticCode,
  type FlagsFileDiagnostic,
  flagOptionsOf,
  parseFlagsFile,
} from './document';
import { parseFlagsSyntax, toJsonValue } from './syntax';

describe('parseFlagsSyntax', () => {
  it('reads source, the flags and the plain values of their bodies', () => {
    const statements = parseFlagsSyntax(`// A comment
/* A comment
   on more lines */
source "shop"

flag newFeature

flag summerSale {
  key: "summer-sale",
  title: "a \\"b\\" \\u00e9",
  'single': 'it\\'s',
  number: -6.5e-1,
  hex: 0xff,
  yes: true,
  nothing: null,
  list: [
    1, // one
    2,
  ],
  "object": { a: 1, "b c": [true] },
}

flag $special_1 {}
`);
    expect(
      statements.map((statement) =>
        statement.kind !== 'flag'
          ? [statement.kind, statement.name]
          : [
              'flag',
              statement.name,
              statement.body ? toJsonValue(statement.body) : undefined,
            ],
      ),
    ).toEqual([
      ['source', 'shop'],
      ['flag', 'newFeature', undefined],
      [
        'flag',
        'summerSale',
        {
          key: 'summer-sale',
          title: 'a "b" é',
          single: "it's",
          number: -0.65,
          hex: 255,
          yes: true,
          nothing: null,
          list: [1, 2],
          object: { a: 1, 'b c': [true] },
        },
      ],
      ['flag', '$special_1', {}],
    ]);
  });

  it('takes a new line instead of a comma, and a source without quotes', () => {
    const statements = parseFlagsSyntax(`source my-source

flag checkout {
  description: "The checkout flow"
  options: [
    "control"
    { value: "express", label: "Express" }
  ]
  defaultValue: "control", // a comma still works
}
`);
    expect(
      statements.map((statement) =>
        statement.kind !== 'flag'
          ? [statement.kind, statement.name]
          : [
              'flag',
              statement.name,
              statement.body && toJsonValue(statement.body),
            ],
      ),
    ).toEqual([
      ['source', 'my-source'],
      [
        'flag',
        'checkout',
        {
          description: 'The checkout flow',
          options: ['control', { value: 'express', label: 'Express' }],
          defaultValue: 'control',
        },
      ],
    ]);
  });

  it('needs a comma between two entries on one line', () => {
    expect(() =>
      parseFlagsSyntax('flag a { type: "string" defaultValue: "x" }'),
    ).toThrow('Expected ",", a new line or "}" in the object.');
    expect(() => parseFlagsSyntax('flag a { options: [1 2] }')).toThrow(
      'Expected ",", a new line or "]" in the array.',
    );
  });

  it.each([
    [
      'flag summer-sale {}',
      'The name of a flag is the JavaScript name which you import. For the key "summer-sale", write: flag summerSale { key: "summer-sale" }.',
    ],
    [
      'flag "summer-sale" {}',
      'The name of a flag is the JavaScript name which you import. For the key "summer-sale", write: flag summerSale { key: "summer-sale" }.',
    ],
    [
      'flag checkout.v2 {}',
      'For the key "checkout.v2", write: flag checkoutV2 { key: "checkout.v2" }.',
    ],
    ['# comment', 'A comment starts with // or /*, as in JavaScript.'],
    ['resource "aws_instance" "web" {}', 'Unknown statement "resource".'],
    [
      'flag a { description = "x" }',
      'Use ":" after the key "description", as in JavaScript.',
    ],
    ['flag a { defaultValue: x }', 'Put text in quotes: "x".'],
    ['flag a { defaultValue: `x` }', 'not a template literal.'],
    [
      'flag a { defaultValue: 1 + 2 }',
      'Expected ",", a new line or "}" in the object.',
    ],
    ['flag a { defaultValue: NaN }', 'NaN has no JSON value'],
    [
      'flag a { defaultValue: undefined }',
      'Leave the field out instead of undefined.',
    ],
    ['flag a { [key]: 1 }', 'Computed keys are not allowed.'],
    ['flag a { description: "open }', 'The string has no closing quote.'],
    ['flag a { defaultValue: 9007199254740993 }', 'The integer is too large'],
    ['source my.source', 'A name with "." needs quotes: source "my.source".'],
    ['source my- ', 'A name can not end with "-".'],
  ])('rejects %j', (text, message) => {
    expect(() => parseFlagsSyntax(text)).toThrow(message);
  });
});

describe('parseFlagsFile', () => {
  it('reads the flags, their keys, sources, types and fields', () => {
    const document = parseFlagsFile(`source shop

flag summerSale {
  key: "summer-sale"
  description: "Shows the summer sale banner"
  defaultValue: false
}

flag checkout {
  type: "string"
  options: ["control", { value: "express", label: "Express" }]
  defaultValue: "control"
}

flag maxItems {
  type: "number"
  options: [10, 20]
}

flag theme {
  type: "json"
  defaultValue: { color: "blue" }
  options: [{ value: { color: "blue" } }, { value: { color: "red" } }]
}

flag bare

flag heroText {
  key: "hero-text"
  source: "marketing"
  type: "string"
  defaultValue: "Welcome"
}

flag notes {
  description: "A long description \\
on two lines."
}
`);
    expect(document.diagnostics).toEqual([]);
    expect(document.source).toBe('shop');
    expect(
      document.flags.map((flag) => [flag.name, flagOptionsOf(flag)]),
    ).toEqual([
      [
        'summerSale',
        {
          key: 'summer-sale',
          source: 'shop',
          type: 'boolean',
          description: 'Shows the summer sale banner',
          defaultValue: false,
        },
      ],
      [
        'checkout',
        {
          key: 'checkout',
          source: 'shop',
          type: 'string',
          options: [
            { value: 'control' },
            { value: 'express', label: 'Express' },
          ],
          defaultValue: 'control',
        },
      ],
      [
        'maxItems',
        {
          key: 'maxItems',
          source: 'shop',
          type: 'number',
          options: [{ value: 10 }, { value: 20 }],
        },
      ],
      [
        'theme',
        {
          key: 'theme',
          source: 'shop',
          type: 'json',
          options: [{ value: { color: 'blue' } }, { value: { color: 'red' } }],
          defaultValue: { color: 'blue' },
        },
      ],
      ['bare', { key: 'bare', source: 'shop', type: 'boolean' }],
      [
        'heroText',
        {
          key: 'hero-text',
          source: 'marketing',
          type: 'string',
          defaultValue: 'Welcome',
        },
      ],
      [
        'notes',
        {
          key: 'notes',
          source: 'shop',
          type: 'boolean',
          description: 'A long description on two lines.',
        },
      ],
    ]);
  });

  it('makes a flag without "type" a boolean flag, with a hint for other values', () => {
    const text = `source shop

flag bare

flag withBoolean {
  defaultValue: true
  options: [true, false]
}

flag withText {
  defaultValue: "on"
}

flag withNumbers {
  options: [1, 2]
}

flag withObject {
  defaultValue: { color: "red" }
}
`;
    const document = parseFlagsFile(text);
    expect(document.flags.map((flag) => [flag.name, flag.type])).toEqual([
      ['bare', 'boolean'],
      ['withBoolean', 'boolean'],
    ]);
    expect(
      document.diagnostics.map((diagnostic) => [
        text.slice(diagnostic.start, diagnostic.start + diagnostic.length),
        diagnostic.message,
      ]),
    ).toEqual([
      [
        '"on"',
        'The flag "withText" has the type boolean, so "defaultValue" must be a boolean. A flag without "type" is a boolean flag. For string values, set type: "string".',
      ],
      [
        '1',
        'The flag "withNumbers" has the type boolean, so each option must be a boolean. A flag without "type" is a boolean flag. For number values, set type: "number".',
      ],
      [
        '2',
        'The flag "withNumbers" has the type boolean, so each option must be a boolean. A flag without "type" is a boolean flag. For number values, set type: "number".',
      ],
      [
        '{ color: "red" }',
        'The flag "withObject" has the type boolean, so "defaultValue" must be a boolean. A flag without "type" is a boolean flag. For objects, arrays, null or values of different types, set type: "json".',
      ],
    ]);
  });

  it('has json flags for each JSON value, e.g. number | null', () => {
    const document = parseFlagsFile(`source shop

flag limit {
  type: "json"
  defaultValue: null
  options: [null, 10, 20]
}

flag steps {
  type: "json"
  options: [[1, 2], { value: { mode: "fast" }, label: "Fast" }]
}

flag withNull {
  type: "number"
  defaultValue: null
}

flag theme {
  type: "object"
}

flag bareObject {
  type: "json"
  options: [{ mode: "fast" }]
}

flag listWithoutType {
  defaultValue: [1]
}
`);
    expect(
      document.flags.map((flag) => [flag.name, flagOptionsOf(flag)]),
    ).toEqual([
      [
        'limit',
        {
          key: 'limit',
          source: 'shop',
          type: 'json',
          defaultValue: null,
          options: [{ value: null }, { value: 10 }, { value: 20 }],
        },
      ],
      [
        'steps',
        {
          key: 'steps',
          source: 'shop',
          type: 'json',
          options: [
            { value: [1, 2] },
            { value: { mode: 'fast' }, label: 'Fast' },
          ],
        },
      ],
    ]);
    expect(document.diagnostics.map(({ message }) => message)).toEqual([
      'The flag "withNull" has the type number, so "defaultValue" must be a number. For objects, arrays, null or values of different types, set type: "json".',
      '"type" must be "boolean", "string", "number", "json". For objects, use "json".',
      'An option with an object as its value must be { value: … }, e.g. { value: { color: "red" } }, because a value and an option look the same.',
      'The flag "listWithoutType" has the type boolean, so "defaultValue" must be a boolean. A flag without "type" is a boolean flag. For objects, arrays, null or values of different types, set type: "json".',
    ]);
  });

  it('needs a source for each flag', () => {
    const text = 'flag a\n\nflag b {\n  source: "shop"\n}\n';
    const document = parseFlagsFile(text);
    expect(document.source).toBeUndefined();
    expect(document.flags.map((flag) => [flag.name, flag.source])).toEqual([
      ['b', 'shop'],
    ]);
    expect(document.diagnostics).toMatchObject([
      {
        code: DiagnosticCode.NoSource,
        message:
          'The flag "a" has no source. Put source <name> before the first flag, e.g. source shop for flags/sources/shop.ts, or give the flag source: "<name>".',
      },
    ]);
  });

  it('points to each error, and keeps the other flags', () => {
    const text = `source self

flag good {
  defaultValue: true
}

flag typo {
  defualtValue: true
}

flag wrongType {
  type: "string"
  defaultValue: 1
}

flag mixed {
  type: "number"
  options: [1, "a"]
}

flag dup {
  type: "string"
  options: ["a", "a"]
}

flag good

flag sameKey {
  key: "good"
}

flag emptyKey {
  key: ""
}

flag badSource {
  source: "a.b"
}

flag default

source "late"
`;
    const document = parseFlagsFile(text);
    expect(document.flags.map((flag) => flag.name)).toEqual(['good']);
    expect(
      document.diagnostics.map((diagnostic) => [
        text.slice(diagnostic.start, diagnostic.start + diagnostic.length),
        diagnostic.message,
      ]),
    ).toEqual([
      [
        'defualtValue',
        'Unknown field "defualtValue" in the flag "typo". Did you mean "defaultValue"?',
      ],
      [
        '1',
        'The flag "wrongType" has the type string, so "defaultValue" must be a string.',
      ],
      [
        '"a"',
        'The flag "mixed" has the type number, so each option must be a number.',
      ],
      ['"a"', 'The option "a" is in "options" two times.'],
      ['good', 'The flag good is declared two times.'],
      [
        '"good"',
        'The flags good and sameKey have the same key "good" in the source "self". Each key can have one flag.',
      ],
      [
        '""',
        '"key" must be the key of the flag in your flag management system, in quotes, e.g. key: "summer-sale".',
      ],
      [
        '"a.b"',
        '"source" must be the name of a source in quotes, e.g. source: "marketing". It starts with a letter, and has only letters, digits, "-" and "_".',
      ],
      [
        'default',
        '"default" is a reserved word of JavaScript, so it can not be the name of a flag. Choose another name, and set the key: flag defaultFlag { key: "default" }.',
      ],
      // The file already has source self
      ['source', 'A flags file has one source.'],
    ]);
  });

  // Strict code, e.g. a module, can not declare a binding with these names
  it.each([
    'eval',
    'arguments',
  ])('does not take %s as the name of a flag', (name) => {
    const document = parseFlagsFile(`source shop\n\nflag ${name}\n`);

    expect(document.diagnostics.map(({ message }) => message)).toEqual([
      `"${name}" is a reserved word of JavaScript, so it can not be the name of a flag. Choose another name, and set the key: flag ${name}Flag { key: "${name}" }.`,
    ]);
    expect(document.flags).toEqual([]);
  });

  it('takes one key in two sources', () => {
    const document = parseFlagsFile(
      'source self\n\nflag banner\n\nflag marketingBanner {\n  key: "banner"\n  source: "marketing"\n}\n',
    );
    expect(document.diagnostics).toEqual([]);
    expect(
      document.flags.map((flag) => [flag.name, flag.key, flag.source]),
    ).toEqual([
      ['banner', 'banner', 'self'],
      ['marketingBanner', 'banner', 'marketing'],
    ]);
  });

  it('warns about a default value which is not an option', () => {
    const document = parseFlagsFile(
      'source self\nflag checkout {\n  type: "string"\n  options: ["a", "b"]\n  defaultValue: "c"\n}\n',
    );
    expect(document.flags).toHaveLength(1);
    expect(document.diagnostics).toMatchObject([
      {
        severity: 'warning',
        message: '"defaultValue" is not one of the options of "checkout".',
      },
    ]);
  });

  it('reads flags with additionalOptions: false, and checks their options and defaultValue', () => {
    const document = parseFlagsFile(`source self

flag phase {
  type: "string"
  options: ["alpha", "beta"]
  defaultValue: "alpha"
  additionalOptions: false
}

flag tier {
  type: "json"
  options: [null, { value: { name: "pro" } }]
  defaultValue: { name: "pro" }
  additionalOptions: false
}

flag noOptions {
  type: "string"
  additionalOptions: false
}

flag empty {
  type: "string"
  options: []
  additionalOptions: false
}

flag outside {
  type: "string"
  options: ["a"]
  defaultValue: "b"
  additionalOptions: false
}

flag notBoolean {
  type: "string"
  options: ["a"]
  additionalOptions: "no"
}
`);
    expect(document.flags.map(flagOptionsOf)).toEqual([
      {
        key: 'phase',
        source: 'self',
        type: 'string',
        options: [{ value: 'alpha' }, { value: 'beta' }],
        additionalOptions: false,
        defaultValue: 'alpha',
      },
      {
        key: 'tier',
        source: 'self',
        type: 'json',
        options: [{ value: null }, { value: { name: 'pro' } }],
        additionalOptions: false,
        defaultValue: { name: 'pro' },
      },
    ]);
    expect(
      document.diagnostics.map(({ severity, message, code }) => ({
        severity,
        message,
        code,
      })),
    ).toEqual([
      {
        severity: 'error',
        message:
          'The flag "noOptions" has additionalOptions: false, so it needs "options": its value is always one of them.',
        code: DiagnosticCode.OptionsRequired,
      },
      {
        severity: 'error',
        message:
          'The flag "empty" has additionalOptions: false, so "options" must not be empty: its value is always one of them.',
        code: DiagnosticCode.OptionsRequired,
      },
      {
        severity: 'error',
        message:
          'The flag "outside" has additionalOptions: false, so "defaultValue" must be one of its options.',
        code: DiagnosticCode.DefaultNotInOptions,
      },
      {
        severity: 'error',
        message: '"additionalOptions" must be true or false.',
        code: DiagnosticCode.InvalidValue,
      },
    ]);
  });

  it('reads the schema of a json flag, and checks it and the values', () => {
    const document = parseFlagsFile(`source self

flag teamIds {
  type: "json"
  schema: { type: "array", items: { type: "string" } }
  defaultValue: ["vercelians"]
}

flag notJson {
  type: "string"
  schema: { type: "string" }
}

flag unknownKeyword {
  type: "json"
  schema: { type: "string", pattern: "^a" }
}

flag wrongDefault {
  type: "json"
  schema: { enum: ["base", null] }
  defaultValue: "premium"
  options: ["base", 1]
}
`);
    expect(document.flags.map(flagOptionsOf)).toEqual([
      {
        key: 'teamIds',
        source: 'self',
        type: 'json',
        schema: { type: 'array', items: { type: 'string' } },
        defaultValue: ['vercelians'],
      },
    ]);
    expect(
      document.diagnostics.map(({ message, code }) => ({ message, code })),
    ).toEqual([
      {
        message:
          'The flag "notJson" has a schema, so its type must be "json": a schema is for objects, arrays, null and values of different types. Set type: "json".',
        code: DiagnosticCode.InvalidSchema,
      },
      {
        message:
          'The schema has the keyword "pattern", which the Flags SDK does not support. Use "type", "enum", "const", "items", "properties", "required", "additionalProperties", "anyOf", "description".',
        code: DiagnosticCode.InvalidSchema,
      },
      {
        message:
          '"defaultValue" of "wrongDefault" does not fit its schema: the value must be one of ["base",null], but it is "premium".',
        code: DiagnosticCode.InvalidSchema,
      },
      {
        message:
          'An option of "wrongDefault" does not fit its schema: the value must be one of ["base",null], but it is 1.',
        code: DiagnosticCode.InvalidSchema,
      },
      {
        message: '"defaultValue" is not one of the options of "wrongDefault".',
        code: DiagnosticCode.DefaultNotInOptions,
      },
    ]);
  });

  it('compares objects as options with keys in any order', () => {
    const document = parseFlagsFile(
      'source self\nflag theme {\n  type: "json"\n  options: [{ value: { a: 1, b: 2 } }]\n  defaultValue: { b: 2, a: 1 }\n}\n',
    );
    expect(document.diagnostics).toEqual([]);
  });

  it('gives a syntax error a position', () => {
    const text = 'flag a {\n  defaultValue: tru,\n}\n';
    const [diagnostic] = parseFlagsFile(text).diagnostics;
    expect(diagnostic).toBeDefined();
    expect(
      formatDiagnostic('app.flags', text, diagnostic as FlagsFileDiagnostic),
    ).toBe(`app.flags:2:17 - error: A flags file has only plain values: strings, numbers, true, false, null, arrays and objects. Put text in quotes: "tru".

    defaultValue: tru,
                  ~~~`);
  });
});
