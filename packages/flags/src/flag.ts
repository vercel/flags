import { getRun, registerBulkFlag } from './evaluate';
import type {
  Flag,
  FlagCallOptions,
  PagesRouterFlag,
  PrecomputedFlag,
} from './flag-types';
import { isOption, optionsCheck } from './lib/additional-options';
import { isFlagType } from './lib/flag-type';
import { isFrameworkSignal } from './lib/framework';
import type { JsonSchema } from './lib/json-schema';
import { schemaProblems, validateWithSchema } from './lib/json-schema';
import { logFlagEvaluation } from './lib/logging';
import { getOptionLabel, normalizeOptions } from './lib/normalize-options';
import { setSpanAttribute, trace } from './lib/tracing';
import { getPrecomputed } from './precompute';
import {
  hasFlagType,
  resolveWithProvider,
  type SourceFlagType,
} from './provider-evaluation';
import { originOfSource, type Source, sourceOf } from './source';
import { measurePhase } from './timings';
import type {
  Decide,
  FlagDeclaration,
  FlagDefinitionsType,
  FlagDefinitionType,
  GenerousOption,
  JsonValue,
  Origin,
  ProviderData,
  ResolvedFlagDeclaration,
  ResolverParams,
} from './types';

function getOrigin<ValueType, EntitiesType>(
  definition: ResolvedFlagDeclaration<ValueType, EntitiesType>,
): string | Origin | undefined {
  if (definition.origin) {
    return definition.origin;
  }
  // The origin of the source, e.g. the dashboard of its flags
  return originOfSource(definition.source, definition.key);
}

/**
 * Declares a feature flag.
 *
 * The flag function evaluates the flag with the OpenFeature provider of its
 * source, or with its own `decide` function, and returns the value.
 *
 * If an override set by Vercel Toolbar, or more precisely if the `flag-overrides` or the `vercel-flag-overrides` cookie, is present then the flag is not evaluated and the value of the override will be returned instead.
 *
 * In both cases this function also calls the `reportValue` function of `flags` so the evaluated flag shows up in Runtime Logs and is available for use with Web Analytics custom server-side events.
 *
 *
 * @param definition - Information about the feature flag.
 * @returns - A feature flag declaration
 */
export function flag<
  ValueType extends JsonValue = boolean | string | number,
  EntitiesType = any,
  InputType = undefined,
>(
  definition: FlagDeclaration<ValueType, EntitiesType, InputType>,
): Flag<ValueType, EntitiesType, InputType> {
  const source = checkSource(definition);
  const resolvedDefinition: ResolvedFlagDeclaration<ValueType, EntitiesType> = {
    key: definition.key,
    defaultValue: definition.defaultValue,
    origin: definition.origin,
    description: definition.description,
    options: definition.options,
    config: definition.config,
    providerOptions: definition.providerOptions,
    type: definition.type,
    additionalOptions: definition.additionalOptions,
    schema: definition.schema,
    // A source module becomes its source
    source,
    validate: validatorOf(definition),
  };

  // Only the flags file compiler supplies this hook.
  type Details = import('./provider-types').ResolutionDetails<unknown>;
  const resolver = (
    definition as {
      __resolve?: (
        params: ResolverParams<unknown, EntitiesType>,
      ) => ValueType | Promise<ValueType>;
    }
  ).__resolve;
  const { run, details } = getRun<ValueType, EntitiesType>(
    resolvedDefinition,
    (capture, readProvider) => {
      if (definition.decide) {
        const decide = definition.decide;
        return (params) => measurePhase('resolve', () => decide(params));
      }
      if (!resolver) {
        return providerDecide<ValueType, EntitiesType>(
          source,
          definition,
          capture,
        );
      }
      return (params) => {
        let pending: Promise<Details> | undefined;
        async function read() {
          let result: Details | undefined;
          const decide = providerDecide<ValueType, EntitiesType>(
            source,
            definition,
            (details) => {
              result = details;
              capture?.(details);
            },
          );
          await decide(params);
          if (!result) {
            throw new Error('Missing provider details');
          }
          return result;
        }
        return measurePhase('resolve', () =>
          resolver({
            ...params,
            key: definition.key,
            evaluateProvider: () => {
              pending ??= readProvider?.() ?? read();
              return pending;
            },
          }),
        );
      };
    },
    definition.decide ? undefined : sourceFlagTypeOf(definition),
    Boolean(resolver),
  );
  const origin = getOrigin(resolvedDefinition);
  const options = normalizeOptions<ValueType>(definition.options);

  const api = trace(
    logFlagEvaluation(
      (...args: any[]) => {
        // Default method, may be overwritten by `getPrecomputed` or `run`
        // which is why we must not trace them directly in here,
        // as the attribute should be part of the `flag` function.
        setSpanAttribute('method', 'decided');

        // the flag was precomputed, works for both App Router and Pages Router
        if (typeof args[0] === 'string' && Array.isArray(args[1])) {
          const [precomputedCode, precomputedGroup, secret] =
            args as Parameters<PrecomputedFlag<ValueType, EntitiesType>>;
          if (precomputedCode && precomputedGroup) {
            setSpanAttribute('method', 'precomputed');
            // A flag with a required input has no precomputed call
            return getPrecomputed(
              api as unknown as Flag<ValueType, EntitiesType>,
              precomputedGroup,
              precomputedCode,
              secret,
            ).then((value) => {
              if (value === undefined) {
                return definition.defaultValue!;
              }
              // A code can be older than the flag, e.g. from before a change
              // of its options: a value which is not valid any more gives the
              // defaultValue, as from a provider
              const problem = resolvedDefinition.validate?.(value);
              if (problem) {
                console.warn(
                  `flags: Flag "${definition.key}" is falling back to its defaultValue. ${problem}`,
                );
                return definition.defaultValue!;
              }
              return value;
            });
          }
        }

        // check if we're being called with a request (Pages Router
        // IncomingMessage, or a NextRequest / Web Request from routing
        // middleware)
        //
        // ideally we'd check args[0] instanceof IncomingMessage, but that leads
        // to build time errors in the host application due to Edge Runtime,
        // so we check for headers on the first arg instead, which indicates a
        // request object
        if (args[0] && typeof args[0] === 'object' && 'headers' in args[0]) {
          const [request] = args as Parameters<
            PagesRouterFlag<ValueType, EntitiesType>
          >;
          return run({ request });
        }

        // the options of the call, e.g. flag({ input })
        if (args[0] && typeof args[0] === 'object') {
          return run(args[0] as FlagCallOptions<InputType>);
        }

        // the flag is being used in app router
        return run({ request: undefined });
      },
      definition.key,
      options,
      isFrameworkSignal,
    ),
    {
      name: 'flag',
      isVerboseTrace: false,
      isIgnoredError: isFrameworkSignal,
      attributes: { key: definition.key, 'feature_flag.key': definition.key },
      attributesSuccess: (value) => {
        const label = getOptionLabel(options, value);
        return label ? { 'feature_flag.result.variant': label } : {};
      },
    },
  ) as Flag<ValueType, EntitiesType, InputType>;

  api.details = details;
  api.key = definition.key;
  api.defaultValue = definition.defaultValue;
  api.origin = origin;
  api.options = options;
  api.description = definition.description;
  api.type = definition.type;
  api.source = source;
  // The manifest needs the original source, even when evaluation uses a different context.
  const declared = (definition as { __declaredSource?: unknown })
    .__declaredSource;
  if (declared !== undefined) {
    Object.defineProperty(api, '__declaredSource', {
      value: sourceOf(declared),
    });
  }
  api.config = definition.config;
  if (definition.additionalOptions === false) {
    api.additionalOptions = false;
  }
  if (definition.schema) {
    api.schema = definition.schema;
  }

  if (!definition.decide && !resolver) {
    registerBulkFlag(api, resolvedDefinition, sourceFlagTypeOf(definition));
  }
  return api;
}

/**
 * The check of the values of a flag, for `additionalOptions: false` and
 * `schema`:
 * `undefined` for a flag without them.
 */
function validatorOf<ValueType>(definition: {
  key: string;
  additionalOptions?: boolean;
  schema?: JsonSchema;
  options?: GenerousOption<ValueType>[];
}): ((value: unknown) => string | undefined) | undefined {
  const { key, schema } = definition;
  const checks: ((value: unknown) => string | undefined)[] = [];
  if (definition.additionalOptions === false) {
    checks.push(optionsCheck(key, normalizeOptions(definition.options) ?? []));
  }
  if (schema) {
    checks.push((value) => {
      const problem = validateWithSchema(schema, value);
      return problem
        ? `The value of the flag "${key}" does not fit its schema: ${problem}.`
        : undefined;
    });
  }
  if (checks.length === 0) {
    return undefined;
  }
  return (value) => {
    for (const check of checks) {
      const problem = check(value);
      if (problem) {
        return problem;
      }
    }
    return undefined;
  };
}

/**
 * The source of a flag declaration, checked. Each flag has a source: the
 * Flags SDK has no adapters, and no `identify`.
 */
function checkSource<ValueType, EntitiesType, InputType>(
  definition: FlagDeclaration<ValueType, EntitiesType, InputType>,
): Source<EntitiesType, InputType> {
  const { key } = definition;
  // For code of v4, which TypeScript does not check
  const legacy = definition as { adapter?: unknown; identify?: unknown };
  if (legacy.adapter !== undefined || legacy.identify !== undefined) {
    throw new TypeError(
      `flags: Flag "${key}" has an adapter or identify. The Flags SDK has no adapters: give the flag a source with an OpenFeature provider, e.g. import * as shop from './flags/sources/shop', and create the evaluation context in getEvaluationContext of the source.`,
    );
  }
  if (definition.source === undefined) {
    throw new TypeError(
      `flags: Flag "${key}" has no source. Each flag has a source with an OpenFeature provider: pass a source module, e.g. import * as shop from './flags/sources/shop', or a source of defineSource().`,
    );
  }
  const source = sourceOf(definition.source);
  if (!source) {
    throw new TypeError(
      `flags: The source of flag "${key}" is not a source. Pass a source module, e.g. import * as shop from './flags/sources/shop', or a source of defineSource().`,
    );
  }
  checkSourceFlagType(definition);
  return source as Source<EntitiesType, InputType>;
}

/**
 * The type of the values of a flag with a source: its field `type`, else
 * boolean, as in flags files. It is never inferred from the values, and the
 * provider evaluates the flag with the method of the type, e.g.
 * `resolveStringEvaluation`.
 */
function sourceFlagTypeOf(definition: { type?: SourceFlagType }) {
  return definition.type ?? 'boolean';
}

/**
 * Throws if the defaultValue or an option of a flag with a source does not
 * have the type of the flag.
 */
function checkSourceFlagType<ValueType, EntitiesType, InputType>(
  definition: FlagDeclaration<ValueType, EntitiesType, InputType>,
): void {
  if (definition.type !== undefined && !isFlagType(definition.type)) {
    throw new TypeError(
      `flags: Flag "${definition.key}" has the type ${JSON.stringify(definition.type)}. The type must be "boolean", "string", "number" or "json".${definition.type === 'object' ? ' For objects, use "json".' : ''}`,
    );
  }
  const type = sourceFlagTypeOf(definition);
  const hint = definition.type
    ? ''
    : ` A flag with a source and without "type" is a boolean flag. Set "type", e.g. type: "string".`;
  if (
    definition.defaultValue !== undefined &&
    !hasFlagType(definition.defaultValue, type)
  ) {
    throw new TypeError(
      `flags: Flag "${definition.key}" has the type ${type}, so its defaultValue must be of that type.${hint}`,
    );
  }
  const options = normalizeOptions<ValueType>(definition.options) ?? [];
  for (const option of options) {
    if (!hasFlagType(option.value, type)) {
      throw new TypeError(
        `flags: Flag "${definition.key}" has the type ${type}, so each option must be of that type.${hint}`,
      );
    }
  }
  if (definition.schema !== undefined) {
    checkSchema(definition, type, options);
  }
  if (definition.additionalOptions === false) {
    if (options.length === 0) {
      throw new TypeError(
        `flags: Flag "${definition.key}" has additionalOptions: false, so it needs options: its value is always one of them.`,
      );
    }
    if (
      definition.defaultValue !== undefined &&
      !isOption(options, definition.defaultValue)
    ) {
      throw new TypeError(
        `flags: Flag "${definition.key}" has additionalOptions: false, so its defaultValue must be one of its options.`,
      );
    }
  }
}

/**
 * Throws if the schema of a flag is not valid, if the flag is not a `json`
 * flag, or if its defaultValue or an option does not fit the schema.
 */
function checkSchema(
  definition: { key: string; schema?: unknown; defaultValue?: unknown },
  type: SourceFlagType,
  options: readonly { value: unknown }[],
): void {
  const { key } = definition;
  if (type !== 'json') {
    throw new TypeError(
      `flags: Flag "${key}" has a schema, but the type ${type}. A schema is for flags of the type json.`,
    );
  }
  const problems = schemaProblems(definition.schema);
  if (problems.length > 0) {
    throw new TypeError(
      `flags: The schema of flag "${key}" is not valid: ${problems.join(' ')}`,
    );
  }
  const schema = definition.schema as JsonSchema;
  if (definition.defaultValue !== undefined) {
    const problem = validateWithSchema(schema, definition.defaultValue);
    if (problem) {
      throw new TypeError(
        `flags: The defaultValue of flag "${key}" does not fit its schema: ${problem}.`,
      );
    }
  }
  for (const option of options) {
    const problem = validateWithSchema(schema, option.value);
    if (problem) {
      throw new TypeError(
        `flags: An option of flag "${key}" does not fit its schema: ${problem}.`,
      );
    }
  }
}

/**
 * The decide function of a flag with a source: the OpenFeature provider of
 * the source evaluates the flag with the evaluation context. An error of the
 * provider throws, so that the flag returns its defaultValue.
 */
function providerDecide<ValueType, EntitiesType>(
  source: Source<EntitiesType, any>,
  definition: {
    key: string;
    type?: SourceFlagType;
    defaultValue?: unknown;
    providerOptions?: Readonly<Record<string, unknown>>;
  },
  capture?: (
    details: import('./provider-types').ResolutionDetails<unknown>,
  ) => void,
): Decide<ValueType, EntitiesType> {
  const type = sourceFlagTypeOf(definition);
  return ({ entities }) =>
    resolveWithProvider({
      capture,
      provider: source.provider,
      providerOptions: definition.providerOptions,
      flagKey: definition.key,
      type,
      defaultValue: definition.defaultValue,
      context: entities,
    }) as Promise<ValueType>;
}

export type KeyedFlagDefinitionType = { key: string } & FlagDefinitionType;

// -----------------------------------------------------------------------------

/**
 * Takes an object whose values are feature flag declarations and
 * turns them into ProviderData to be returned through `/.well-known/vercel/flags`.
 */
export function getProviderData(
  flags: Record<
    string,
    // accept an unknown array
    KeyedFlagDefinitionType | readonly unknown[]
  >,
): ProviderData {
  const definitions = Object.values(flags)
    // filter out precomputed arrays
    .filter((i): i is KeyedFlagDefinitionType => !Array.isArray(i))
    .reduce<FlagDefinitionsType>((acc, d) => {
      // maps the existing type from the facet definitions to the type
      // the toolbar expects
      acc[d.key] = {
        options: d.options,
        origin: d.origin,
        description: d.description,
        defaultValue: d.defaultValue,
        declaredInCode: true,
      } satisfies FlagDefinitionType;
      return acc;
    }, {});

  return { definitions, hints: [] };
}
