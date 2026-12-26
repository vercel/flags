import { waitUntil as defaultWaitUntil } from '@vercel/functions';
import { dequal } from 'dequal/lite';
import { bulkEvaluate, evaluate } from './client-evaluation';
import { Controller, type ControllerOptions } from './controller';
import { Authentication } from './controller/auth';
import { getExperimentLayerId } from './evaluate';
import type {
  BulkEvaluateInput,
  EvaluationResult,
  experimental_EvaluationOptions,
  experimental_Exposure,
  experimental_ReportExposures,
  FlagsClient,
  Packed,
  Value,
} from './types';
import { hasRequestHeaders } from './utils/request-context';

/**
 * Options for createClient
 */
export type CreateClientOptions<Entity = Record<string, unknown>> = Omit<
  ControllerOptions,
  'auth'
> & {
  /**
   * Reads the flags of another project in the same team with this
   * deployment's OIDC token. The other project must have connected this
   * project first. Cannot be combined with an SDK key.
   */
  projectId?: string;
  /**
   * Reports experiment exposures produced by evaluation calls.
   *
   * @remarks This API is not supported for general use yet. Do not use it
   * unless Vercel has explicitly enabled it for you.
   */
  experimental_reportExposures?: experimental_ReportExposures<Entity>;
};

export function createClient<Entities = Record<string, unknown>>(
  options: CreateClientOptions<Entities>,
): FlagsClient<Entities>;
export function createClient<Entities = Record<string, unknown>>(
  sdkKeyOrConnectionString?: string,
  options?: CreateClientOptions<Entities>,
): FlagsClient<Entities>;
export function createClient<Entities = Record<string, unknown>>(
  sdkKeyOrConnectionStringOrOptions?: string | CreateClientOptions<Entities>,
  options?: CreateClientOptions<Entities>,
): FlagsClient<Entities> {
  const optionsOnly =
    typeof sdkKeyOrConnectionStringOrOptions === 'object' &&
    sdkKeyOrConnectionStringOrOptions !== null;
  const sdkKeyOrConnectionString = optionsOnly
    ? undefined
    : sdkKeyOrConnectionStringOrOptions;
  const createClientOptions = optionsOnly
    ? sdkKeyOrConnectionStringOrOptions
    : options;

  const { experimental_reportExposures, projectId, ...controllerOptions } =
    createClientOptions ?? {};
  const auth = new Authentication(sdkKeyOrConnectionString, { projectId });
  const waitUntil = controllerOptions.waitUntil ?? defaultWaitUntil;
  // The project is known without the environment, which the static bundled
  // lookup also needs, so it does not depend on VERCEL_ENV.
  const originProjectId = auth.sdkKey
    ? undefined
    : (auth.sourceProjectId ?? process.env.VERCEL_PROJECT_ID);

  const controller = new Controller({
    auth,
    ...controllerOptions,
    waitUntil,
  });

  const origin = {
    provider: 'vercel',
    sdkKey: auth.sdkKey,
    ...(originProjectId ? { projectId: originProjectId } : null),
  };
  let initialized = false;
  let initPromise: Promise<void> | undefined;
  const pendingExposureReports = new Set<Promise<void>>();

  // All callers share setup. A failed attempt can be retried.
  function setUp(): Promise<void> {
    initPromise ??= controller.initialize({ prepareRequest: false }).then(
      () => {
        initialized = true;
      },
      (error) => {
        initPromise = undefined;
        throw error;
      },
    );
    return initPromise;
  }

  function report(
    exposures: readonly experimental_Exposure[],
    entity: Readonly<Entities>,
  ): void {
    if (!experimental_reportExposures || exposures.length === 0) {
      return;
    }

    const pending = (async () => {
      try {
        await experimental_reportExposures(exposures, entity);
      } catch (error) {
        console.error(
          '@vercel/flags-core: Failed to report experiment exposures',
          error,
        );
      }
    })();
    pendingExposureReports.add(pending);
    void pending.finally(() => pendingExposureReports.delete(pending));

    try {
      waitUntil(pending);
    } catch {
      // waitUntil is best-effort; the reporter can still finish on its own.
    }
  }

  function getExposure<T>(
    flagKey: string,
    result: EvaluationResult<T>,
  ): experimental_Exposure | null {
    if (!result.experiment) {
      return null;
    }
    return {
      flagKey,
      experimentId: result.experiment.id,
      variantId: result.experiment.variantId,
      base: result.experiment.base,
      ...(result.experiment.rampId === undefined
        ? {}
        : { rampId: result.experiment.rampId }),
      ...(result.experiment.rampPercentage === undefined
        ? {}
        : { rampPercentage: result.experiment.rampPercentage }),
      ...(result.experiment.layerId === undefined
        ? {}
        : { layerId: result.experiment.layerId }),
      assignmentReason: result.experiment.assignmentReason,
    };
  }

  return {
    origin,
    initialize: async () => {
      await setUp();
      // Inside a request, also prepare the cache for that request.
      if (hasRequestHeaders()) {
        await controller.initialize();
      }
    },
    shutdown: async () => {
      await controller.shutdown();
      while (pendingExposureReports.size > 0) {
        await Promise.all(pendingExposureReports);
      }
      initialized = false;
      initPromise = undefined;
    },
    getDatafile: async () => {
      // A snapshot shares initialization already in flight but never starts it.
      if (!initialized && initPromise) {
        try {
          await initPromise;
        } catch {
          // Initialization failed — let getDatafile handle its own fallbacks
        }
      }
      return controller.getDatafile();
    },
    getFallbackDatafile: () => controller.getFallbackDatafile(),
    evaluate: async <T = Value, E = Entities>(
      flagKey: string,
      defaultValue?: T,
      entities?: E,
      options?: experimental_EvaluationOptions,
    ): Promise<EvaluationResult<T>> => {
      if (!initialized) {
        try {
          await setUp();
        } catch {
          // Initialization failed — let evaluate() handle the fallback
          // chain (last known value → datafile → bundled → defaultValue → throw)
        }
      }
      const entity = entities ?? ({} as E);
      const result = await evaluate<T, E>(
        controller,
        flagKey,
        defaultValue,
        entity,
      );
      if (
        experimental_reportExposures &&
        options?.experimental_exposureLogging !== false
      ) {
        const exposure = getExposure(flagKey, result);
        if (exposure) {
          report([exposure], entity as unknown as Readonly<Entities>);
        }
      }
      return result;
    },
    bulkEvaluate: async <T = Value, E = Entities>(
      flags: BulkEvaluateInput<T>[],
      entities?: E,
      options?: experimental_EvaluationOptions,
    ): Promise<Record<string, EvaluationResult<T>>> => {
      if (!initialized) {
        try {
          await setUp();
        } catch {
          // Initialization failed — let bulkEvaluate() handle the fallback
          // chain (last known value → datafile → bundled → defaultValue → throw)
        }
      }
      const entity = entities ?? ({} as E);
      const results = await bulkEvaluate<T, E>(controller, flags, entity);
      if (
        experimental_reportExposures &&
        options?.experimental_exposureLogging !== false
      ) {
        const exposures: experimental_Exposure[] = [];
        const seen = new Set<string>();
        for (const flag of flags) {
          if (
            flag.options?.experimental_exposureLogging === false ||
            seen.has(flag.key)
          ) {
            continue;
          }
          seen.add(flag.key);
          const result = results[flag.key];
          if (!result) {
            continue;
          }
          const exposure = getExposure(flag.key, result);
          if (exposure) {
            exposures.push(exposure);
          }
        }
        report(exposures, entity as unknown as Readonly<Entities>);
      }
      return results;
    },
    experimental_reportOverride: async <T = Value, E = Entities>({
      key,
      value,
      entities,
    }: {
      key: string;
      value: T;
      entities?: E;
    }): Promise<void> => {
      if (!experimental_reportExposures) {
        return;
      }

      try {
        if (!initialized) {
          await setUp();
        }
        const datafile = await controller.getDatafile();
        const definition = datafile.definitions[key] as Packed.FlagDefinition;
        const experiment = definition?.experiment;
        if (!experiment) {
          return;
        }

        const variantIndex = definition.variants.findIndex((variant) =>
          dequal(variant, value),
        );
        const variantId =
          variantIndex < 0
            ? null
            : (definition.variantIds?.[variantIndex] ?? null);
        const entity = entities ?? ({} as E);
        const layerId = getExperimentLayerId(experiment);
        report(
          [
            {
              flagKey: key,
              experimentId: experiment.id,
              variantId,
              base: experiment.base,
              rampId: experiment.rampId,
              rampPercentage: experiment.rampPercentage,
              ...(layerId === undefined ? {} : { layerId }),
              assignmentReason: 'override',
            },
          ],
          entity as unknown as Readonly<Entities>,
        );
      } catch (error) {
        console.error(
          '@vercel/flags-core: Failed to report experiment override',
          error,
        );
      }
    },
  };
}

let defaultFlagsClient: FlagsClient | undefined;

/** Reset the default client for tests. */
export function resetDefaultFlagsClient() {
  defaultFlagsClient = undefined;
}

/** Lazily creates the default client with process.env.FLAGS. */
export const flagsClient: FlagsClient = new Proxy({} as FlagsClient, {
  get(_, prop) {
    defaultFlagsClient ??= createClient(process.env.FLAGS);
    return defaultFlagsClient[prop as keyof FlagsClient];
  },
});
