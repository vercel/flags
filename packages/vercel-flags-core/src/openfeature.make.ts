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

function resolutionMetadata(result: EvaluationResult<unknown>) {
  if (result.experiment) {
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

type BulkItem = {
  key: string;
  type: 'boolean' | 'string' | 'number' | 'json';
  defaultValue: unknown;
  providerOptions?: Readonly<Record<string, unknown>>;
};

function resolution<T>(
  flagKey: string,
  type: BulkItem['type'],
  defaultValue: T,
  result?: EvaluationResult<T>,
): ResolutionDetails<T> {
  if (!result || result.reason === Reason.ERROR) {
    return {
      value: defaultValue,
      reason: StandardResolutionReasons.ERROR,
      errorCode: ErrorCode.GENERAL,
      errorMessage: result?.errorMessage,
    };
  }
  if (type !== 'json' && typeof result.value !== type) {
    return {
      value: defaultValue,
      reason: StandardResolutionReasons.ERROR,
      errorCode: ErrorCode.TYPE_MISMATCH,
      errorMessage: `Expected ${type} value for flag "${flagKey}"`,
    };
  }
  return {
    value: result.value as T,
    reason: mapReason(result.reason),
    ...resolutionMetadata(result),
    ...(type === 'boolean' ? {} : { errorMessage: result.errorMessage }),
  };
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

    /** Experimental Flags SDK extension. Results follow input order. */
    async experimental_resolveBulkEvaluation(
      items: readonly BulkItem[],
      context: EvaluationContext,
    ): Promise<ResolutionDetails<unknown>[]> {
      const results = await this.client.bulkEvaluate<unknown>(
        items.map(({ key, defaultValue, providerOptions }) => ({
          key,
          defaultValue,
          options: evaluationOptions(providerOptions),
        })),
        context,
      );
      return items.map(({ key, type, defaultValue }) =>
        resolution(key, type, defaultValue, results[key]),
      );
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

      return resolution(flagKey, 'boolean', defaultValue, result);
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

      return resolution(flagKey, 'string', defaultValue, result);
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

      return resolution(flagKey, 'number', defaultValue, result);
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

      return resolution(flagKey, 'json', defaultValue, result);
    }
  };
}
