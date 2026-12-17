/**
 * OpenFeature provider for Next.js App Router
 *
 * There is also openfeature.default.ts which targets default runtimes.
 * If you update this file, please update openfeature.default.ts as well.
 *
 * This file should stay equivalent to openfeature.default.ts, except that it
 * imports from index.next-js to get cached functions.
 */

import {
  ErrorCode,
  type EvaluationContext,
  type JsonValue,
  type Logger,
  type Provider,
  type ProviderMetadata,
  type ResolutionDetails,
  type ResolutionReason,
  StandardResolutionReasons,
} from '@openfeature/server-sdk';
import {
  type EvaluationResult,
  type FlagsClient,
  ResolutionReason as Reason,
} from './types';

// The optional fifth argument is a Flags SDK extension to OpenFeature.
function evaluationOptions(options?: Readonly<Record<string, unknown>>) {
  if (options?.experimental_exposureLogging === false) {
    return { experimental_exposureLogging: false };
  }
  return undefined;
}

function resolutionMetadata(
  result: EvaluationResult<unknown>,
  options?: Readonly<Record<string, unknown>>,
) {
  if (options?.includeResolutionDetails === true && result.experiment) {
    return {
      flagMetadata: {
        'vercel.assignmentReason': result.experiment.assignmentReason,
      },
    };
  }
  return undefined;
}

function mapReason(reason: Reason): ResolutionReason {
  switch (reason) {
    case Reason.ERROR:
      return StandardResolutionReasons.ERROR;
    case Reason.PAUSED:
      return StandardResolutionReasons.STATIC;
    case Reason.FALLTHROUGH:
      return StandardResolutionReasons.DEFAULT;
    case Reason.TARGET_MATCH:
    case Reason.RULE_MATCH:
      return StandardResolutionReasons.TARGETING_MATCH;
    default:
      return StandardResolutionReasons.UNKNOWN;
  }
}

export function make(
  createClient: (sdkKeyOrConnectionString: string) => FlagsClient,
  defaultFlagsClient: FlagsClient,
) {
  return class VercelProvider implements Provider {
    readonly metadata: ProviderMetadata = {
      name: 'vercel-nodejs-provider',
    } as const;

    readonly runsOn = 'server';
    readonly client: FlagsClient;

    /**
     * For the Flags SDK (`flags`): the client reports each evaluation to the
     * Vercel request context itself, so the SDK must not report it again.
     */
    readonly config = { reportValue: false } as const;

    constructor();
    constructor(client: FlagsClient);
    constructor(connectionString: string);
    constructor(
      clientOrConnectionString: FlagsClient | string = defaultFlagsClient,
    ) {
      if (typeof clientOrConnectionString === 'string') {
        this.client = createClient(clientOrConnectionString);
      } else {
        this.client = clientOrConnectionString;
      }
    }

    async initialize(context?: EvaluationContext): Promise<void> {
      await this.client.initialize();
    }

    async onClose() {
      await this.client.shutdown();
    }

    /**
     * For the Flags SDK (`flags`): reports a value of its override cookie,
     * e.g. the exposure of an experiment, without an evaluation.
     *
     * @remarks This API is not supported for general use yet. Do not use it
     * unless Vercel has explicitly enabled it for you.
     */
    async experimental_reportOverride(params: {
      key: string;
      value: unknown;
      context: EvaluationContext;
      providerOptions?: Readonly<Record<string, unknown>>;
    }): Promise<void> {
      if (params.providerOptions?.experimental_exposureLogging === false) {
        return;
      }
      await this.client.experimental_reportOverride?.({
        key: params.key,
        value: params.value,
        entities: params.context,
      });
    }

    async resolveBooleanEvaluation(
      flagKey: string,
      defaultValue: boolean,
      context: EvaluationContext,
      _logger?: Logger,
      providerOptions?: Readonly<Record<string, unknown>>,
    ): Promise<ResolutionDetails<boolean>> {
      const result = await this.client.evaluate<boolean>(
        flagKey,
        defaultValue,
        context,
        evaluationOptions(providerOptions),
      );

      if (result.reason === Reason.ERROR) {
        return {
          value: defaultValue,
          reason: StandardResolutionReasons.ERROR,
          errorCode: ErrorCode.GENERAL,
          errorMessage: result.errorMessage,
        };
      }

      if (typeof result.value !== 'boolean') {
        return {
          value: defaultValue,
          reason: StandardResolutionReasons.ERROR,
          errorCode: ErrorCode.TYPE_MISMATCH,
          errorMessage: `Expected boolean value for flag "${flagKey}"`,
        };
      }

      return {
        value: result.value,
        reason: mapReason(result.reason),
        ...resolutionMetadata(result, providerOptions),
      };
    }

    async resolveStringEvaluation(
      flagKey: string,
      defaultValue: string,
      context: EvaluationContext,
      _logger?: Logger,
      providerOptions?: Readonly<Record<string, unknown>>,
    ): Promise<ResolutionDetails<string>> {
      const result = await this.client.evaluate<string>(
        flagKey,
        defaultValue,
        context,
        evaluationOptions(providerOptions),
      );

      if (result.reason === Reason.ERROR) {
        return {
          value: defaultValue,
          reason: StandardResolutionReasons.ERROR,
          errorCode: ErrorCode.GENERAL,
          errorMessage: result.errorMessage,
        };
      }

      if (typeof result.value !== 'string') {
        return {
          value: defaultValue,
          reason: StandardResolutionReasons.ERROR,
          errorCode: ErrorCode.TYPE_MISMATCH,
          errorMessage: `Expected string value for flag "${flagKey}"`,
        };
      }

      return {
        value: result.value,
        reason: mapReason(result.reason),
        ...resolutionMetadata(result, providerOptions),
        errorMessage: result.errorMessage,
      };
    }

    async resolveNumberEvaluation(
      flagKey: string,
      defaultValue: number,
      context: EvaluationContext,
      _logger?: Logger,
      providerOptions?: Readonly<Record<string, unknown>>,
    ): Promise<ResolutionDetails<number>> {
      const result = await this.client.evaluate<number>(
        flagKey,
        defaultValue,
        context,
        evaluationOptions(providerOptions),
      );

      if (result.reason === Reason.ERROR) {
        return {
          value: defaultValue,
          reason: StandardResolutionReasons.ERROR,
          errorCode: ErrorCode.GENERAL,
          errorMessage: result.errorMessage,
        };
      }

      if (typeof result.value !== 'number') {
        return {
          value: defaultValue,
          reason: StandardResolutionReasons.ERROR,
          errorCode: ErrorCode.TYPE_MISMATCH,
          errorMessage: `Expected number value for flag "${flagKey}"`,
        };
      }

      return {
        value: result.value,
        reason: mapReason(result.reason),
        ...resolutionMetadata(result, providerOptions),
        errorMessage: result.errorMessage,
      };
    }

    async resolveObjectEvaluation<T extends JsonValue>(
      flagKey: string,
      defaultValue: T,
      context: EvaluationContext,
      _logger?: Logger,
      providerOptions?: Readonly<Record<string, unknown>>,
    ): Promise<ResolutionDetails<T>> {
      const result = await this.client.evaluate<T>(
        flagKey,
        defaultValue,
        context,
        evaluationOptions(providerOptions),
      );

      if (result.reason === Reason.ERROR) {
        return {
          value: defaultValue,
          reason: StandardResolutionReasons.ERROR,
          errorCode: ErrorCode.GENERAL,
          errorMessage: result.errorMessage,
        };
      }

      return {
        value: result.value,
        reason: mapReason(result.reason),
        ...resolutionMetadata(result, providerOptions),
        errorMessage: result.errorMessage,
      };
    }
  };
}
