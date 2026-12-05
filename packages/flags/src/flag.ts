import { BULK_IDENTIFY_REF, BULKABLE, getRun } from './evaluate';
import type {
  Flag,
  FlagCallOptions,
  PagesRouterFlag,
  PrecomputedFlag,
} from './flag-types';
import { isFrameworkSignal } from './lib/framework';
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
import type {
  Adapter,
  Decide,
  FlagDeclaration,
  FlagDefinitionsType,
  FlagDefinitionType,
  Identify,
  JsonValue,
  Origin,
  ProviderData,
  ResolvedFlagDeclaration,
} from './types';

function getDecide<ValueType, EntitiesType>(
  definition: ResolvedFlagDeclaration<ValueType, EntitiesType>,
): Decide<ValueType, EntitiesType> {
  if (definition.adapter && typeof definition.adapter.decide !== 'function') {
    throw new Error(
      `flags: The adapter passed to flag "${definition.key}" does not have a "decide" method.`,
    );
  }

  if (
    typeof definition.decide !== 'function' &&
    typeof definition.adapter?.decide !== 'function'
  ) {
    throw new Error(
      `flags: You passed a flag declaration that does not have a "decide" method for flag "${definition.key}"`,
    );
  }

  return function decide(params) {
    if (typeof definition.decide === 'function') {
      return definition.decide(params);
    }
    if (typeof definition.adapter?.decide === 'function') {
      return definition.adapter.decide({ key: definition.key, ...params });
    }
    throw new Error(`flags: No decide function provided for ${definition.key}`);
  };
}

function getIdentify<ValueType, EntitiesType>(
  definition: ResolvedFlagDeclaration<ValueType, EntitiesType>,
): Identify<EntitiesType> {
  return function identify(params) {
    if (typeof definition.identify === 'function') {
      return definition.identify(params);
    }
    if (typeof definition.adapter?.identify === 'function') {
      return definition.adapter.identify(params);
    }
    return definition.identify;
  };
}

function getOrigin<ValueType, EntitiesType>(
  definition: ResolvedFlagDeclaration<ValueType, EntitiesType>,
): string | Origin | undefined {
  if (definition.origin) return definition.origin;
  // The origin of the source, e.g. the dashboard of its flags
  if (definition.source) {
    return originOfSource(definition.source, definition.key);
  }
  if (typeof definition.adapter?.origin === 'function')
    return definition.adapter.origin(definition.key);
  return definition.adapter?.origin;
}

/**
 * Declares a feature flag.
 *
 * This a feature flag function. When that function is called it will call the flag's `decide` function and return the result.
 *
 * If an override set by Vercel Toolbar, or more precisely if the `flag-overrides` or the `vercel-flag-overrides` cookie, is present then the `decide` function will not be called and the value of the override will be returned instead.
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
  // Allow passing the adapter factory directly (`adapter: vercelAdapter`) as a
  // shorthand for calling it (`adapter: vercelAdapter()`). Resolve it once here
  // so every consumer below works with a concrete Adapter instance. A flag
  // with a source has no adapter: the provider of the source evaluates it.
  let adapter: Adapter<ValueType, EntitiesType> | undefined;
  if (source) {
    adapter = undefined;
  } else if (typeof definition.adapter === 'function') {
    adapter = definition.adapter();
  } else {
    adapter = definition.adapter;
  }
  // Cast: spreading the discriminated union widens `decide`/`adapter` so TS no
  // longer sees the "decide or adapter is present" guarantee, but the original
  // `definition` upheld it and we only narrowed `adapter` to an instance.
  const resolvedDefinition = {
    ...definition,
    adapter,
    // A source module becomes its source
    source,
    // A flag with a source and without its own decide: the provider
    decide:
      definition.decide ??
      (source
        ? providerDecide<ValueType, EntitiesType>(source, definition)
        : undefined),
  } as ResolvedFlagDeclaration<ValueType, EntitiesType>;

  const decide = getDecide<ValueType, EntitiesType>(resolvedDefinition);
  // A flag with a source gets its entities from the source, see `getRun`
  const identify = source
    ? undefined
    : getIdentify<ValueType, EntitiesType>(resolvedDefinition);
  const run = getRun<ValueType, EntitiesType>(resolvedDefinition, decide);
  const origin = getOrigin(resolvedDefinition);
  const options = normalizeOptions<ValueType>(definition.options);

  const api = trace(
    logFlagEvaluation(
      async (...args: any[]) => {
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
            const value = await getPrecomputed(
              api as unknown as Flag<ValueType, EntitiesType>,
              precomputedGroup,
              precomputedCode,
              secret,
            );
            if (value === undefined) return definition.defaultValue!;
            return value;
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
          return run({ identify, request });
        }

        // the options of the call, e.g. flag({ input })
        if (args[0] && typeof args[0] === 'object') {
          const { input, request } = args[0] as FlagCallOptions<InputType>;
          return run({ identify, request, input });
        }

        // the flag is being used in app router
        return run({ identify, request: undefined });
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

  api.key = definition.key;
  api.defaultValue = definition.defaultValue;
  api.origin = origin;
  api.options = options;
  api.description = definition.description;
  api.type = definition.type;
  api.identify = identify
    ? trace(identify, {
        isVerboseTrace: false,
        name: 'identify',
        isIgnoredError: isFrameworkSignal,
        attributes: { key: definition.key },
      })
    : identify;
  api.decide = trace(decide, {
    isVerboseTrace: false,
    name: 'decide',
    isIgnoredError: isFrameworkSignal,
    attributes: { key: definition.key },
  });
  api.run = trace(run, {
    isVerboseTrace: false,
    name: 'run',
    isIgnoredError: isFrameworkSignal,
    attributes: { key: definition.key },
  });
  api.adapter = adapter;
  api.source = source;
  api.config = definition.config;

  // Internal markers used by `evaluate()` to partition flags into adapter
  // groups. See `./evaluate.ts` for the symbol definitions.
  // The flags of a source share its adapter, so they can be evaluated
  // together also without an `adapterId`.
  (api as any)[BULK_IDENTIFY_REF] =
    source ?? definition.identify ?? adapter?.identify ?? null;
  (api as any)[BULKABLE] =
    !definition.decide &&
    !!adapter?.bulkDecide &&
    (source !== undefined || adapter.adapterId !== undefined);

  return api;
}

/**
 * The source of a flag declaration, checked. A flag with a source has no
 * adapter and no identify.
 */
function checkSource<ValueType, EntitiesType, InputType>(
  definition: FlagDeclaration<ValueType, EntitiesType, InputType>,
): Source<EntitiesType, InputType> | undefined {
  const { key } = definition;
  if (definition.source === undefined) {
    return undefined;
  }
  const source = sourceOf(definition.source);
  if (!source) {
    throw new TypeError(
      `flags: The source of flag "${key}" is not a source. Pass a source module, e.g. import * as shop from './flags/sources/shop', or a source of defineSource().`,
    );
  }
  if (definition.adapter !== undefined || definition.identify !== undefined) {
    throw new TypeError(
      `flags: Flag "${key}" has a source, so it can not also have an adapter or identify. The source gives the provider and the evaluation context.`,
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
  for (const option of normalizeOptions<ValueType>(definition.options) ?? []) {
    if (!hasFlagType(option.value, type)) {
      throw new TypeError(
        `flags: Flag "${definition.key}" has the type ${type}, so each option must be of that type.${hint}`,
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
  definition: { key: string; type?: SourceFlagType; defaultValue?: unknown },
): Decide<ValueType, EntitiesType> {
  const type = sourceFlagTypeOf(definition);
  return ({ entities }) =>
    resolveWithProvider({
      provider: source.provider,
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
