/**
 * The flags file format, which declares the flags of an application. See
 * "Flags files" in SPEC.md.
 *
 * ```
 * source shop
 *
 * flag summerSale {
 *   key: "summer-sale"
 *   description: "Shows the summer sale banner"
 *   defaultValue: false
 * }
 * ```
 */
import {
  FLAG_TYPES,
  type FlagType,
  hasFlagType,
  isPlainObject,
  typeOfValue,
} from '../lib/flag-type';
import { canonicalJson } from '../lib/json-equal';
import {
  type JsonSchema,
  schemaProblems,
  validateWithSchema,
} from '../lib/json-schema';
import {
  FlagsSyntaxError,
  type ObjectEntry,
  type ObjectValue,
  parseFlagsSyntax,
  type Span,
  type Statement,
  toJsonValue,
  type Value,
} from './syntax';

export type { Span } from './syntax';

export type { FlagType };

/**
 * The extension of flags files.
 */
export const FLAGS_FILE_EXTENSION = '.flags';

export interface FlagsFileDiagnostic {
  readonly severity: 'error' | 'warning';
  readonly message: string;
  readonly start: number;
  readonly length: number;
  /** A stable number for each kind of diagnostic */
  readonly code: number;
}

/**
 * The numbers of the diagnostics. They do not change between versions.
 */
export const DiagnosticCode = {
  Syntax: 1,
  UnknownKey: 2,
  InvalidValue: 3,
  TypeMismatch: 4,
  DuplicateOption: 5,
  /** Two flags with the same key in one source */
  DuplicateKey: 6,
  NotAFlag: 7,
  DefaultNotInOptions: 8,
  /** A flag without a source, in a file without `source` */
  NoSource: 9,
  /** A flag with `additionalOptions: false` without options */
  OptionsRequired: 11,
  /** A schema which is not valid, or a value which does not fit it */
  InvalidSchema: 12,
} as const;

export interface FlagsFileOption {
  readonly value: unknown;
  readonly label?: string;
}

/**
 * One flag of a flags file.
 */
export interface FlagsFileFlag {
  /**
   * The name after `flag`: the name of the export, which the application
   * imports, e.g. `summerSale`.
   */
  readonly name: string;
  readonly nameSpan: Span;
  /**
   * The key of the flag in the flag management system: the field `key`, or
   * else the name.
   */
  readonly key: string;
  /** The value of the field `key`, if the flag has it */
  readonly keySpan?: Span;
  /**
   * The name of the source of the flag: the field `source`, or the source
   * of the file, e.g. `shop` for `flags/sources/shop.ts`.
   */
  readonly source: string;
  readonly providerOptions?: unknown;
  readonly origin?: unknown;
  readonly resolver?: string;
  readonly context?: string | null;
  /** The value of the field `source`, if the flag has it */
  readonly sourceSpan?: Span;
  /** The statement of the flag, with its body */
  readonly span: Span;
  readonly type: FlagType;
  readonly description?: string;
  readonly defaultValue?: unknown;
  readonly options?: readonly FlagsFileOption[];
  /**
   * `false` if the value is always one of the options: the type of the flag
   * is the union of their values, and the SDK checks each value.
   */
  readonly additionalOptions?: false;
  /**
   * The schema of the values of a `json` flag, a subset of JSON Schema. The
   * type of the flag comes from it, and the SDK checks each value.
   */
  readonly schema?: JsonSchema;
}

export interface FlagsFileDocument {
  /**
   * The default source of the flags of the file: `source`, if the file has
   * it. A flag can have another source in its field `source`.
   */
  readonly source?: string;
  /** The value of `source`, if the file has it */
  readonly sourceSpan?: Span;
  readonly flags: readonly FlagsFileFlag[];
  readonly diagnostics: readonly FlagsFileDiagnostic[];
}

const FLAG_FIELDS = [
  'key',
  'source',
  'context',
  'resolver',
  'providerOptions',
  'origin',
  'description',
  'type',
  'defaultValue',
  'options',
  'additionalOptions',
  'schema',
];
const OPTION_FIELDS = ['value', 'label'];
// As for the names of the source modules, flags/sources/<name>.ts
const SOURCE_NAME = /^[a-z][a-z0-9_-]*$/i;

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
// Words which can not be the name of a binding. An export can have such a
// name, but an import of it needs `as`. `eval` and `arguments` can not be
// the name of a binding in strict code, and a module is strict.
const RESERVED = new Set(
  'break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await eval arguments'.split(
    ' ',
  ),
);

/**
 * Whether a name can be imported without quotes, e.g. `import { name }`.
 */
export function isPlainIdentifier(name: string): boolean {
  return IDENTIFIER.test(name) && !RESERVED.has(name);
}

/** The closest of the words, for "Did you mean …?" */
function closest(
  word: string,
  candidates: readonly string[],
): string | undefined {
  const distance = (a: string, b: string): number => {
    const row = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
      let previous = row[0] ?? 0;
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const current = row[j] ?? 0;
        const cost =
          a[i - 1]?.toLowerCase() === b[j - 1]?.toLowerCase() ? 0 : 1;
        row[j] = Math.min(current + 1, (row[j - 1] ?? 0) + 1, previous + cost);
        previous = current;
      }
    }
    return row[b.length] ?? Number.POSITIVE_INFINITY;
  };
  let best: string | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const d = distance(word, candidate);
    if (d < bestDistance) {
      best = candidate;
      bestDistance = d;
    }
  }
  return bestDistance <= Math.max(2, Math.floor(word.length / 3))
    ? best
    : undefined;
}

/** The values of a type, for the hints */
const VALUES_OF: Record<FlagType, string> = {
  boolean: 'boolean values',
  string: 'string values',
  number: 'number values',
  json: 'objects, arrays, null or values of different types',
};

/** The hint for the type "object", which is "json" */
function objectHint(type: string | undefined): string {
  return type === 'object' ? ' For objects, use "json".' : '';
}

function describe(type: FlagType): string {
  if (type === 'json') {
    return 'a JSON value';
  }
  return `a ${type}`;
}

class Analyzer {
  readonly diagnostics: FlagsFileDiagnostic[] = [];

  report(
    code: number,
    message: string,
    span: Span,
    severity: 'error' | 'warning' = 'error',
  ): void {
    this.diagnostics.push({
      severity,
      message,
      start: span.start,
      length: Math.max(span.end - span.start, 1),
      code,
    });
  }

  unknown(
    name: string,
    span: Span,
    known: readonly string[],
    what: string,
    where: string,
  ): void {
    const suggestion = closest(name, known);
    this.report(
      DiagnosticCode.UnknownKey,
      `Unknown ${what} "${name}" ${where}.${suggestion ? ` Did you mean "${suggestion}"?` : ` Use ${known.map((field) => `"${field}"`).join(', ')}.`}`,
      span,
    );
  }

  json(value: Value): { ok: true; value: unknown } | { ok: false } {
    try {
      return { ok: true, value: toJsonValue(value) };
    } catch (error) {
      if (error instanceof FlagsSyntaxError) {
        this.report(DiagnosticCode.Syntax, error.message, {
          start: error.start,
          end: error.start + error.length,
        });
        return { ok: false };
      }
      throw error;
    }
  }

  options(
    value: Value,
  ): { option: FlagsFileOption; span: Span; explicit: boolean }[] | undefined {
    if (value.kind !== 'array') {
      this.report(
        DiagnosticCode.InvalidValue,
        '"options" must be an array, e.g. ["control", "express"].',
        value.span,
      );
      return undefined;
    }
    const result: { option: FlagsFileOption; span: Span; explicit: boolean }[] =
      [];
    for (const item of value.items) {
      const isOption =
        item.kind === 'object' &&
        item.entries.some((entry) => entry.key === 'value');
      if (!isOption) {
        const json = this.json(item);
        if (json.ok) {
          result.push({
            option: { value: json.value },
            span: item.span,
            explicit: false,
          });
        }
        continue;
      }
      let optionValue: { ok: true; value: unknown } | { ok: false } = {
        ok: false,
      };
      let label: string | undefined;
      let valid = true;
      for (const entry of item.kind === 'object' ? item.entries : []) {
        if (entry.key === 'value') {
          optionValue = this.json(entry.value);
          valid &&= optionValue.ok;
        } else if (entry.key === 'label') {
          if (entry.value.kind === 'string') {
            label = entry.value.value;
          } else {
            valid = false;
            this.report(
              DiagnosticCode.InvalidValue,
              '"label" must be a string.',
              entry.value.span,
            );
          }
        } else {
          valid = false;
          this.unknown(
            entry.key,
            entry.keySpan,
            OPTION_FIELDS,
            'key',
            'in an option',
          );
        }
      }
      if (valid && optionValue.ok) {
        result.push({
          option: {
            value: optionValue.value,
            ...(label !== undefined ? { label } : {}),
          },
          span: item.span,
          explicit: true,
        });
      }
    }
    return result;
  }

  flag(
    name: string,
    nameSpan: Span,
    defaultSource: string | undefined,
    defaultContext: string | undefined,
    span: Span,
    body: ObjectValue | undefined,
  ): FlagsFileFlag | undefined {
    // The messages name a flag by its name, as the file does
    const key = name;
    const fields = new Map<string, ObjectEntry>();
    let valid = true;
    for (const entry of body?.entries ?? []) {
      if (!FLAG_FIELDS.includes(entry.key)) {
        valid = false;
        this.unknown(
          entry.key,
          entry.keySpan,
          FLAG_FIELDS,
          'field',
          `in the flag "${key}"`,
        );
        continue;
      }
      if (fields.has(entry.key)) {
        valid = false;
        this.report(
          DiagnosticCode.Syntax,
          `The field "${entry.key}" is defined two times.`,
          entry.keySpan,
        );
        continue;
      }
      fields.set(entry.key, entry);
    }

    let systemKey: { value: string; span: Span } | undefined;
    const keyField = fields.get('key');
    if (keyField) {
      if (keyField.value.kind === 'string' && keyField.value.value !== '') {
        systemKey = { value: keyField.value.value, span: keyField.value.span };
      } else {
        valid = false;
        this.report(
          DiagnosticCode.InvalidValue,
          '"key" must be the key of the flag in your flag management system, in quotes, e.g. key: "summer-sale".',
          keyField.value.span,
        );
      }
    }

    let source: { value: string; span: Span } | undefined;
    const sourceField = fields.get('source');
    if (sourceField) {
      if (
        sourceField.value.kind === 'string' &&
        SOURCE_NAME.test(sourceField.value.value)
      ) {
        source = {
          value: sourceField.value.value,
          span: sourceField.value.span,
        };
      } else {
        valid = false;
        this.report(
          DiagnosticCode.InvalidValue,
          '"source" must be the name of a source in quotes, e.g. source: "marketing". It starts with a letter, and has only letters, digits, "-" and "_".',
          sourceField.value.span,
        );
      }
    }

    let description: string | undefined;
    let context: string | null | undefined = defaultContext;
    const contextField = fields.get('context')?.value;
    if (contextField?.kind === 'null') {
      context = null;
    } else if (
      contextField?.kind === 'string' &&
      SOURCE_NAME.test(contextField.value)
    ) {
      context = contextField.value;
    } else if (contextField) {
      this.report(
        DiagnosticCode.Syntax,
        'Use a context name in quotes or null.',
        contextField.span,
      );
      valid = false;
    }
    const metadata: Record<string, unknown> = {};
    for (const field of ['providerOptions', 'origin']) {
      const node = fields.get(field)?.value;
      if (!node) {
        continue;
      }
      if (
        node.kind !== 'object' &&
        !(field === 'origin' && node.kind === 'string')
      ) {
        this.report(DiagnosticCode.Syntax, `Invalid ${field}.`, node.span);
        valid = false;
        continue;
      }
      const json = this.json(node);
      if (json.ok) {
        metadata[field] = json.value;
      } else {
        valid = false;
      }
    }
    const descriptionField = fields.get('description');
    if (descriptionField) {
      if (descriptionField.value.kind === 'string') {
        description = descriptionField.value.value;
      } else {
        valid = false;
        this.report(
          DiagnosticCode.InvalidValue,
          '"description" must be a string.',
          descriptionField.value.span,
        );
      }
    }

    let declaredType: FlagType | undefined;
    const typeField = fields.get('type');
    if (typeField) {
      const value = typeField.value;
      if (
        value.kind === 'string' &&
        (FLAG_TYPES as readonly string[]).includes(value.value)
      ) {
        declaredType = value.value as FlagType;
      } else {
        valid = false;
        this.report(
          DiagnosticCode.InvalidValue,
          `"type" must be ${FLAG_TYPES.map((type) => `"${type}"`).join(', ')}.${objectHint(value.kind === 'string' ? value.value : undefined)}`,
          value.span,
        );
      }
    }

    let defaultValue: { value: unknown; span: Span } | undefined;
    const defaultField = fields.get('defaultValue');
    if (defaultField) {
      const json = this.json(defaultField.value);
      if (json.ok) {
        defaultValue = { value: json.value, span: defaultField.value.span };
      } else {
        valid = false;
      }
    }

    const optionsField = fields.get('options');
    const options = optionsField ? this.options(optionsField.value) : undefined;
    if (optionsField && !options) {
      valid = false;
    }

    // additionalOptions: false, as additionalProperties: false of JSON Schema
    let onlyOptions = false;
    const additionalOptionsField = fields.get('additionalOptions');
    if (additionalOptionsField) {
      if (additionalOptionsField.value.kind === 'boolean') {
        onlyOptions = !additionalOptionsField.value.value;
      } else {
        valid = false;
        this.report(
          DiagnosticCode.InvalidValue,
          '"additionalOptions" must be true or false.',
          additionalOptionsField.value.span,
        );
      }
    }
    if (onlyOptions && optionsField && options?.length === 0) {
      valid = false;
      this.report(
        DiagnosticCode.OptionsRequired,
        `The flag "${key}" has additionalOptions: false, so "options" must not be empty: its value is always one of them.`,
        optionsField.value.span,
      );
    } else if (onlyOptions && !optionsField && additionalOptionsField) {
      valid = false;
      this.report(
        DiagnosticCode.OptionsRequired,
        `The flag "${key}" has additionalOptions: false, so it needs "options": its value is always one of them.`,
        additionalOptionsField.keySpan,
      );
    }

    let schema: JsonSchema | undefined;
    const schemaField = fields.get('schema');
    if (schemaField) {
      const json = this.json(schemaField.value);
      if (!json.ok) {
        valid = false;
      } else if ((declaredType ?? 'boolean') !== 'json') {
        valid = false;
        this.report(
          DiagnosticCode.InvalidSchema,
          `The flag "${key}" has a schema, so its type must be "json": a schema is for objects, arrays, null and values of different types. Set type: "json".`,
          schemaField.keySpan,
        );
      } else {
        const problems = schemaProblems(json.value);
        if (problems.length > 0) {
          valid = false;
          for (const problem of problems) {
            this.report(
              DiagnosticCode.InvalidSchema,
              `${problem.charAt(0).toUpperCase()}${problem.slice(1)}`,
              schemaField.value.span,
            );
          }
        } else {
          schema = json.value as JsonSchema;
        }
      }
    }

    const resolverField = fields.get('resolver')?.value;
    let resolver: string | undefined;
    if (
      resolverField?.kind === 'string' &&
      SOURCE_NAME.test(resolverField.value)
    ) {
      resolver = resolverField.value;
    } else if (resolverField) {
      this.report(
        DiagnosticCode.Syntax,
        'Use a resolver name in quotes.',
        resolverField.span,
      );
      valid = false;
    }
    if (!source && !defaultSource && !resolver) {
      valid = false;
      this.report(
        DiagnosticCode.NoSource,
        `The flag "${key}" has no source. Put source <name> before the first flag, e.g. source shop for flags/sources/shop.ts, or give the flag source: "<name>".`,
        nameSpan,
      );
    }

    // The type: as declared, else boolean. It is never inferred from the
    // values, so that a flag changes its type only with a change of "type".
    const type: FlagType = declaredType ?? 'boolean';
    // The hint for a value of another type, without "type"
    const hintFor = (value: unknown): string => {
      const other = typeOfValue(value);
      if (declaredType) {
        // e.g. null for a number flag: number | null is a json flag
        return other === 'json'
          ? ' For objects, arrays, null or values of different types, set type: "json".'
          : '';
      }
      return ` A flag without "type" is a boolean flag. For ${VALUES_OF[other]}, set type: "${other}".`;
    };

    if (defaultValue && !hasFlagType(defaultValue.value, type)) {
      valid = false;
      this.report(
        DiagnosticCode.TypeMismatch,
        `The flag "${key}" has the type ${type}, so "defaultValue" must be ${describe(type)}.${hintFor(defaultValue.value)}`,
        defaultValue.span,
      );
    }
    if (schema && defaultValue) {
      const problem = validateWithSchema(schema, defaultValue.value);
      if (problem) {
        valid = false;
        this.report(
          DiagnosticCode.InvalidSchema,
          `"defaultValue" of "${key}" does not fit its schema: ${problem}.`,
          defaultValue.span,
        );
      }
    }
    for (const { option, span: optionSpan } of schema ? (options ?? []) : []) {
      const problem = validateWithSchema(schema as JsonSchema, option.value);
      if (problem) {
        valid = false;
        this.report(
          DiagnosticCode.InvalidSchema,
          `An option of "${key}" does not fit its schema: ${problem}.`,
          optionSpan,
        );
      }
    }
    const seen = new Set<string>();
    for (const { option, span: optionSpan, explicit } of options ?? []) {
      if (!hasFlagType(option.value, type)) {
        valid = false;
        this.report(
          DiagnosticCode.TypeMismatch,
          `The flag "${key}" has the type ${type}, so each option must be ${describe(type)}.${hintFor(option.value)}`,
          optionSpan,
        );
        continue;
      }
      if (isPlainObject(option.value) && !explicit) {
        valid = false;
        this.report(
          DiagnosticCode.InvalidValue,
          'An option with an object as its value must be { value: … }, e.g. { value: { color: "red" } }, because a value and an option look the same.',
          optionSpan,
        );
        continue;
      }
      const id = canonicalJson(option.value);
      if (seen.has(id)) {
        valid = false;
        this.report(
          DiagnosticCode.DuplicateOption,
          `The option ${id} is in "options" two times.`,
          optionSpan,
        );
      }
      seen.add(id);
    }
    if (
      defaultValue &&
      options &&
      options.length > 0 &&
      !seen.has(canonicalJson(defaultValue.value))
    ) {
      // With additionalOptions: false, the type would not allow the
      // defaultValue
      if (onlyOptions) {
        valid = false;
        this.report(
          DiagnosticCode.DefaultNotInOptions,
          `The flag "${key}" has additionalOptions: false, so "defaultValue" must be one of its options.`,
          defaultValue.span,
        );
      } else {
        this.report(
          DiagnosticCode.DefaultNotInOptions,
          `"defaultValue" is not one of the options of "${key}".`,
          defaultValue.span,
          'warning',
        );
      }
    }

    if (!valid) {
      return undefined;
    }
    return {
      name,
      nameSpan,
      key: systemKey?.value ?? name,
      ...(systemKey ? { keySpan: systemKey.span } : {}),
      ...metadata,
      ...(context !== undefined ? { context } : {}),
      source: source?.value ?? defaultSource ?? '',
      ...(resolver ? { resolver } : {}),
      ...(source ? { sourceSpan: source.span } : {}),
      span,
      type,
      ...(description !== undefined ? { description } : {}),
      ...(defaultValue ? { defaultValue: defaultValue.value } : {}),
      ...(options ? { options: options.map(({ option }) => option) } : {}),
      ...(onlyOptions ? { additionalOptions: false as const } : {}),
      ...(schema ? { schema } : {}),
    };
  }
}

/**
 * Reads a flags file. It never throws: an error in the file is a
 * diagnostic with its position. A flag with an error is not in `flags`.
 */
export function parseFlagsFile(text: string): FlagsFileDocument {
  const analyzer = new Analyzer();
  let statements: Statement[];
  try {
    statements = parseFlagsSyntax(text);
  } catch (error) {
    if (error instanceof FlagsSyntaxError) {
      analyzer.report(DiagnosticCode.Syntax, error.message, {
        start: error.start,
        end: error.start + error.length,
      });
      return { flags: [], diagnostics: analyzer.diagnostics };
    }
    throw error;
  }

  let source: string | undefined;
  let sourceSpan: Span | undefined;
  let context: string | undefined;
  let seenSource = false;
  let seenFlag = false;
  const flags: FlagsFileFlag[] = [];
  const names = new Set<string>();
  // The name of the flag of each source and key
  const keys = new Map<string, string>();
  for (const statement of statements) {
    if (statement.kind === 'context') {
      if (
        seenFlag ||
        context !== undefined ||
        !SOURCE_NAME.test(statement.name)
      ) {
        analyzer.report(
          DiagnosticCode.Syntax,
          'Specify one valid context before the first flag.',
          statement.nameSpan,
        );
      } else {
        context = statement.name;
      }
      continue;
    }
    if (statement.kind === 'source') {
      if (seenSource) {
        analyzer.report(
          DiagnosticCode.Syntax,
          'A flags file has one source.',
          statement.keywordSpan,
        );
        continue;
      }
      seenSource = true;
      if (seenFlag) {
        analyzer.report(
          DiagnosticCode.Syntax,
          'Put source before the first flag.',
          statement.keywordSpan,
        );
      }
      if (SOURCE_NAME.test(statement.name)) {
        source = statement.name;
        sourceSpan = statement.nameSpan;
      } else {
        analyzer.report(
          DiagnosticCode.InvalidValue,
          'The name of a source starts with a letter, and has only letters, digits, "-" and "_", e.g. source shop.',
          statement.nameSpan,
        );
      }
      continue;
    }
    seenFlag = true;
    const name = statement.name;
    if (!isPlainIdentifier(name)) {
      analyzer.report(
        DiagnosticCode.InvalidValue,
        `"${name}" is a reserved word of JavaScript, so it can not be the name of a flag. Choose another name, and set the key: flag ${name}Flag { key: "${name}" }.`,
        statement.nameSpan,
      );
      continue;
    }
    if (names.has(name)) {
      analyzer.report(
        DiagnosticCode.Syntax,
        `The flag ${name} is declared two times.`,
        statement.nameSpan,
      );
      continue;
    }
    names.add(name);
    const flag = analyzer.flag(
      name,
      statement.nameSpan,
      source,
      context,
      statement.span,
      statement.body,
    );
    if (!flag) {
      continue;
    }
    // A key can be in a file once for each source
    const id = JSON.stringify([flag.source, flag.key]);
    const other = keys.get(id);
    if (other !== undefined) {
      analyzer.report(
        DiagnosticCode.DuplicateKey,
        `The flags ${other} and ${name} have the same key "${flag.key}" in the source "${flag.source}". Each key can have one flag.`,
        flag.keySpan ?? flag.nameSpan,
      );
      continue;
    }
    keys.set(id, name);
    flags.push(flag);
  }

  return {
    ...(source ? { source } : {}),
    ...(sourceSpan ? { sourceSpan } : {}),
    flags,
    diagnostics: analyzer.diagnostics,
  };
}

/**
 * The fields of a flag as plain data. For the tests and for tools.
 *
 * @internal
 */
export function flagOptionsOf(flag: FlagsFileFlag): Record<string, unknown> {
  return {
    key: flag.key,
    ...(flag.source ? { source: flag.source } : {}),
    ...(flag.resolver ? { resolver: flag.resolver } : {}),
    ...(flag.origin !== undefined ? { origin: flag.origin } : {}),
    ...(flag.providerOptions ? { providerOptions: flag.providerOptions } : {}),
    ...(flag.context !== undefined ? { context: flag.context } : {}),
    type: flag.type,
    ...(flag.options ? { options: flag.options } : {}),
    ...(flag.additionalOptions === false ? { additionalOptions: false } : {}),
    ...(flag.schema ? { schema: flag.schema } : {}),
    ...(flag.description !== undefined
      ? { description: flag.description }
      : {}),
    ...(flag.defaultValue !== undefined
      ? { defaultValue: flag.defaultValue }
      : {}),
  };
}
