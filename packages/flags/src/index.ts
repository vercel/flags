export { version } from '../package.json';
export { clearDedupeCacheForCurrentRequest, dedupe } from './dedupe';
export { FlagEvaluationError } from './errors';
export { evaluate, getEvaluatedFlagValues } from './evaluate';
export {
  flag,
  getProviderData,
  type KeyedFlagDefinitionType,
} from './flag';
export type {
  AnyFlag,
  AppRouterFlag,
  Flag,
  FlagCallOptions,
  FlagDetails,
  FlagDetailsOptions,
  FlagOfSource,
  FlagRequest,
  FlagValue,
  FlagWithInput,
  PagesRouterFlag,
  PagesRouterRequest,
  PrecomputedFlag,
} from './flag-types';
export {
  createAccessProof,
  decryptFlagDefinitions,
  decryptFlagValues,
  decryptOverrides,
  encryptFlagDefinitions,
  encryptFlagValues,
  encryptOverrides,
  verifyAccessProof,
} from './lib/crypto';
export { signOverrides } from './lib/flag-overrides-platform';
export type { FlagType, Json } from './lib/flag-type';
export type { FrameworkBinding, FrameworkRequest } from './lib/framework';
export type { JsonSchema, JsonSchemaType } from './lib/json-schema';
export { setLoggerProvider } from './lib/logging';
export { mergeProviderData } from './lib/merge-provider-data';
export { reportValue } from './lib/report-value';
export { safeJsonStringify } from './lib/safe-json-stringify';
export { setTracerProvider } from './lib/tracing';
export { verifyAccess } from './lib/verify-access';
export {
  combine,
  deserialize,
  generatePermutations,
  getPrecomputed,
  precompute,
  serialize,
} from './precompute';
export type {
  EvaluationContext,
  EvaluationContextValue,
  Logger,
  OpenFeatureContext,
  PrimitiveValue,
  Provider,
  ProviderMetadata,
  ResolutionDetails,
} from './provider-types';
export type { FlagsRequest, FlagsRequestInit } from './request';
export {
  defineSource,
  type GetEvaluationContext,
  type GetEvaluationContextParams,
  type Source,
  type SourceOptions,
} from './source';
export {
  HeadersAdapter,
  type ReadonlyHeaders,
} from './spec-extension/adapters/headers';
export {
  type ReadonlyRequestCookies,
  RequestCookiesAdapter,
} from './spec-extension/adapters/request-cookies';
export { experimental_measureFlags, type FlagTimings } from './timings';
export {
  type InMemoryResolver,
  type InMemoryResolvers,
  TypedInMemoryProvider,
  type TypedInMemoryProviderOptions,
} from './typed-in-memory-provider';
export type {
  ApiData,
  Decide,
  FlagDeclaration,
  FlagDefinitionsType,
  FlagDefinitionType,
  FlagOptionType,
  FlagOverridesType,
  FlagValuesType,
  GenerousOption,
  JsonValue,
  Origin,
  ProviderData,
  ResolverParams,
} from './types';
