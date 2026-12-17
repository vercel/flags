import type { FlagType } from './lib/flag-type';
import type { JsonSchema } from './lib/json-schema';
import type { ResolutionDetails } from './provider-types';
import type { EvaluationContextGuard, Source, SourceModule } from './source';
import type { ReadonlyHeaders } from './spec-extension/adapters/headers';
import type { ReadonlyRequestCookies } from './spec-extension/adapters/request-cookies';

export type { ReadonlyHeaders } from './spec-extension/adapters/headers';
export type { ReadonlyRequestCookies } from './spec-extension/adapters/request-cookies';

export type FlagParamsType = {
  headers: ReadonlyHeaders;
  cookies: ReadonlyRequestCookies;
};

/**
 * Data flag providers can return to integrate with the toolbar.
 */
export type ProviderData = {
  definitions: FlagDefinitionsType;
  hints: { key: string; text: string }[];
};

/**
 * Describes the provider of a feature flag
 */
export type Origin =
  | {
      provider: 'vercel';
      projectId: string;
    }
  | {
      provider: 'global-config';
      globalConfigId: string;
      globalConfigItemKey?: string;
      teamSlug: string;
    }
  | {
      /** @deprecated Use `global-config` instead. */
      provider: 'edge-config';
      edgeConfigId: string;
      edgeConfigItemKey?: string;
      teamSlug: string;
    }
  | Record<string, unknown>;

/**
 * Data returned by the .well-known/vercel/flags API Route which the toolbar understands.
 */
export type ApiData = {
  /**
   * Metadata about your application's feature flags
   */
  definitions?: FlagDefinitionsType;
  /**
   * Hints show up in the toolbar. They are meant to be used in case loading
   * data from your flag provider fails. For example when the provider fails to
   * responed or the configuration is invalid due to a missing environment variable.
   */
  hints?: ProviderData['hints'];
  /**
   * Sets the encryption mode for the vercel-flag-overrides cookie
   * - when set to "encrypted" the toolbar will store encrypted overrides
   * - when set to "plaintext" the toolbar will store plaintext overrides
   */
  overrideEncryptionMode?: 'encrypted' | 'plaintext';
};

/**
 * Represents a JSON stringifiable value.
 *
 * This is essentially just `any` to make it easy to work with, but we use a dedicated type to signal the intent.
 */
export type JsonValue = any;

export interface FlagOptionType {
  value: JsonValue;
  label?: string;
}

export interface FlagDefinitionType {
  options?: FlagOptionType[];
  /**
   * The URL where the feature flag can be managed.
   */
  origin?: string | Origin;
  description?: string;
  /**
   * When a feature flag is declared through `flag` or `declareFlag` instead
   * of being loaded from an external source like a feature flag provider's SDK
   * then this will be `true`.
   */
  declaredInCode?: boolean;
  /**
   * The defaultValue defined in code which will be used when the flag
   * can not be loaded from the provider or throws an error.
   */
  defaultValue?: JsonValue;
  /**
   * The timestamp in milliseconds of when the flag was updated.
   */
  updatedAt?: number;
  /**
   * The timestamp in milliseconds of when the flag was created.
   */
  createdAt?: number;
}

/**
 * Definitions of a feature flags.
 *
 * Definitions are data like the description, available options, or its origin.
 */
export type FlagDefinitionsType = Record<string, FlagDefinitionType>;

/**
 * Values of feature flags.
 *
 * This record consists of key-value pairs of flag keys and the value they resolved to.
 */
export type FlagValuesType = Record<string, JsonValue>;

/**
 * Overrides of feature flags.
 *
 * This record consists of key-value pairs of flag keys and the override to be used for them.
 */
export type FlagOverridesType = Record<string, JsonValue>;

////////////////////////////////////////////////////////////
// Usage in Code
////////////////////////////////////////////////////////////

export type FlagOption<T> = { value: T; label?: string };

export type GenerousOption<T> = boolean extends T
  ? boolean | FlagOption<T>
  : T extends string | number
    ? T | FlagOption<T>
    : FlagOption<T>;

export type Decide<ValueType, EntitiesType> = (
  params: FlagParamsType & {
    entities?: EntitiesType;
  },
) => Promise<ValueType> | ValueType;

/**
 * Parameters of a `.flags` resolver. `ProviderValue` describes the raw
 * provider value. The resolver can return a different public flag value.
 */
export type ResolverParams<
  ProviderValue = unknown,
  Entities = unknown,
> = FlagParamsType & {
  entities?: Entities;
  key: string;
  /** Read the source provider once per resolution, only if called. */
  evaluateProvider: () => Promise<ResolutionDetails<ProviderValue>>;
};

/**
 * The fields of a {@link FlagDeclaration} which the Flags SDK works with
 * after `flag()` checked the source.
 */
export type ResolvedFlagDeclaration<ValueType, EntitiesType> = Pick<
  FlagDeclaration<ValueType, EntitiesType>,
  | 'key'
  | 'defaultValue'
  | 'origin'
  | 'description'
  | 'options'
  | 'config'
  | 'providerOptions'
  | 'type'
  | 'additionalOptions'
  | 'schema'
> & {
  decide?: Decide<ValueType, EntitiesType>;
  source: Source<EntitiesType, any>;
  /**
   * Checks a value of the flag: `undefined` if it is valid, else the
   * message of the problem, e.g. for a flag with `additionalOptions: false` or a
   * `schema`.
   */
  validate?: (value: unknown) => string | undefined;
};

/**
 * Definition when declaring a feature flag, as provided to `flag(declaration)`
 */
export type FlagDeclaration<ValueType, EntitiesType, InputType = undefined> = {
  /**
   * The key of the feature flag
   */
  key: string;
  /**
   * An optional defaultValue which will be used when the flag's `decide` function returns undefined or throws an error. Catches async errors too.
   */
  defaultValue?: ValueType;
  /**
   * A URL where this feature flag can be managed. Will show up in Vercel Toolbar.
   */
  origin?: string | Origin;
  /**
   * A description of this feature flag. Will show up in Vercel Toolbar.
   */
  description?: string;
  /**
   * The type of the values: `boolean` without it. The provider of the source
   * evaluates the flag with the method of the type, e.g.
   * `resolveStringEvaluation`, and `defaultValue` and `options` must have
   * the type. `json` is any JSON value, e.g. an object, an array or
   * `number | null`.
   */
  type?: FlagType;
  /**
   * An array containing available options.
   *
   * The returend value does not need to be declared in `options`, but it's recommended as all declared options show up in Vercel Toolbar.
   *
   * Value is required, but the label is optional.
   * @example `[{ label: "Off", value: false }, { label: "On", value: true }]`
   *
   * Non-objects like strings can be passed using shorthands which will be used as values without labels.
   * @example `["EUR", "USD"]`
   */
  options?: GenerousOption<ValueType>[];
  /**
   * Whether the flag can have values which are not in its `options`: `true`
   * without it. With `false`, as `additionalProperties: false` in JSON
   * Schema, the value of the flag is always one of its `options`. A value of
   * the provider, of `decide` or of an override which is not an option is a
   * type mismatch: the flag returns its `defaultValue`, and ignores the
   * override. `options` must not be empty, and `defaultValue` must be one of
   * them. In flags files, the type of the flag is then the union of the
   * values of its options, e.g. `"control" | "express"`.
   */
  additionalOptions?: boolean;
  /**
   * The schema of the values of a `json` flag: a subset of JSON Schema with
   * `type`, `enum`, `const`, `items`, `properties`, `required`,
   * `additionalProperties`, `anyOf` and `description`. A value of the
   * provider, of `decide` or of an override which does not fit is a type
   * mismatch: the flag returns its `defaultValue`, and ignores the
   * override. `defaultValue` and `options` must fit. In flags files, the
   * type of the flag comes from the schema, e.g. `readonly string[]`.
   *
   * @example `{ type: "array", items: { type: "string" } }`
   */
  schema?: JsonSchema;
  /**
   * Per-flag settings for the source provider. The Flags SDK passes these
   * as an optional fifth argument after the OpenFeature logger and to
   * experimental_reportOverride. They are not targeting attributes.
   * Providers must explicitly support this Flags SDK extension.
   */
  providerOptions?: Readonly<Record<string, unknown>>;
  /**
   * Configuration options that can be passed to the flag.
   */
  config?: {
    reportValue?: boolean;
  };
  /**
   * The source of the flag: a source module, e.g.
   * `import * as shop from './flags/sources/shop'`, or a source of
   * `defineSource`. The OpenFeature provider of the source evaluates the
   * flag, with the evaluation context of `getEvaluationContext`.
   */
  // A source of defineSource fits this type too
  source: SourceModule<EntitiesType, InputType> &
    EvaluationContextGuard<EntitiesType>;
  /**
   * Decides the value instead of the provider of the source, e.g. for a
   * flag which only the code decides. Receives the evaluation context of
   * the source as `entities`, and the headers and the cookies of the
   * request.
   */
  decide?: Decide<ValueType, EntitiesType>;
};
