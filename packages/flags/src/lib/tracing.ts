import type {
  Attributes,
  AttributeValue,
  Span,
  Tracer,
  TracerProvider,
} from '@opentelemetry/api';
import { AsyncLocalStorage } from 'async_hooks';
import { name as pkgName, version } from '../../package.json';

// Use a symbol to avoid having global variable that is scoped to this file,
// as it can lead to issues with cjs and mjs being used at the same time.
const vercelFlagsTraceSymbol = Symbol.for('flags:global-trace');

/**
 * Allows setting the `@opentelemetry/api` tracer provider to generate traces
 * for `flags` operations.
 */
export function setTracerProvider(tracer: TracerProvider): void {
  Reflect.set(globalThis, vercelFlagsTraceSymbol, tracer);
}

export function hasTracer(): boolean {
  return !!Reflect.get(globalThis, vercelFlagsTraceSymbol);
}

function getTracer(): Tracer | undefined {
  const maybeTraceApi = Reflect.get(globalThis, vercelFlagsTraceSymbol) as
    | undefined
    | TracerProvider;
  return maybeTraceApi?.getTracer(pkgName, version);
}

function isPromise<T>(p: unknown): p is Promise<T> {
  return (
    p !== null &&
    typeof p === 'object' &&
    'then' in p &&
    typeof p.then === 'function'
  );
}

const spanContext = new AsyncLocalStorage<Map<string, AttributeValue>>();

export function setSpanAttribute(name: string, value: AttributeValue) {
  spanContext.getStore()?.set(name, value);
}

const spanErrors = new WeakMap<Map<string, AttributeValue>, unknown>();

/**
 * Marks the active span as failed even though the traced function resolves,
 * e.g. when a flag falls back to its `defaultValue` after an error.
 */
export function setSpanError(error: unknown) {
  const store = spanContext.getStore();
  if (store) {
    spanErrors.set(store, error);
  }
}

export function trace<F extends (...args: any) => any>(
  fn: F,
  options: {
    name: string;
    /** Defaults to `true`. If set to `false`, it'll trace regardless of `VERCEL_FLAGS_TRACE_VERBOSE`. */
    isVerboseTrace?: boolean;
    attributes?: Attributes;
    attributesSuccess?: (
      result: ReturnType<F> extends PromiseLike<infer U> ? U : ReturnType<F>,
    ) => Attributes;
    attributesError?: (error: Error) => Attributes;
    /**
     * Returns `true` for errors that are control flow rather than failures of
     * the traced function (e.g. framework redirects). When it returns `true`,
     * the span is reported as successful (status Ok) and `attributesError` is
     * not applied, but the error still propagates to the caller. Deciding what
     * counts as control flow is left to the caller so this tracer stays
     * framework-agnostic.
     */
    isIgnoredError?: (error: unknown) => boolean;
  } = {
    name: fn.name,
  },
): F {
  // Records an error on the span unless the caller classifies it as control
  // flow. Shared by the async-rejection and synchronous-throw paths below.
  const recordError = (span: Span, error: unknown): void => {
    // A throwing classifier or a hostile error object must not skip span.end().
    let ignored = false;
    try {
      ignored = options.isIgnoredError?.(error) === true;
    } catch {
      ignored = false;
    }

    if (ignored) {
      span.setStatus({ code: 1 }); // 1 = Ok
      return;
    }

    let message: string | undefined;
    try {
      if (error instanceof Error) {
        message = error.message;
      }
    } catch {
      message = undefined;
    }

    try {
      if (options.attributesError) {
        span.setAttributes(options.attributesError(error as Error));
      }
    } catch {
      // A throwing attributes callback must not drop the status message.
    }

    span.setStatus({
      code: 2, // 2 = Error
      message,
    });
  };
  const setSuccessStatus = (span: Span): void => {
    const store = spanContext.getStore();
    if (store && spanErrors.has(store)) {
      recordError(span, spanErrors.get(store));
      return;
    }
    span.setStatus({ code: 1 }); // 1 = Ok
  };
  const traced = function (this: unknown, ...args: unknown[]): unknown {
    const tracer = getTracer();
    if (!tracer) return fn.apply(this, args);

    const shouldTrace =
      options.isVerboseTrace === false ||
      process.env.VERCEL_FLAGS_TRACE_VERBOSE === 'true';
    if (!shouldTrace) return fn.apply(this, args);

    return spanContext.run(new Map(), () =>
      tracer.startActiveSpan(options.name, (span) => {
        if (options.attributes) span.setAttributes(options.attributes);

        try {
          const result = fn.apply(this, args);

          if (isPromise(result)) {
            const fail = (error: unknown) => {
              try {
                recordError(span, error);
                spanContext.getStore()?.forEach((value, key) => {
                  span.setAttribute(key, value);
                });
              } finally {
                span.end();
              }
            };
            // One reaction per span. Keep errors in telemetry callbacks
            // separate from the original promise returned to the caller.
            void result.then((value) => {
              try {
                if (options.attributesSuccess) {
                  span.setAttributes(
                    options.attributesSuccess(
                      value as ReturnType<F> extends PromiseLike<infer U>
                        ? U
                        : ReturnType<F>,
                    ),
                  );
                }
                spanContext.getStore()?.forEach((value, key) => {
                  span.setAttribute(key, value);
                });
                setSuccessStatus(span);
              } catch (error) {
                fail(error);
                return;
              }
              span.end();
            }, fail);
          } else {
            if (options.attributesSuccess) {
              span.setAttributes(options.attributesSuccess(result));
            }

            spanContext.getStore()?.forEach((value, key) => {
              span.setAttribute(key, value);
            });

            setSuccessStatus(span);
            span.end();
          }

          return result as unknown;
        } catch (error: any) {
          try {
            recordError(span, error);

            spanContext.getStore()?.forEach((value, key) => {
              span.setAttribute(key, value);
            });
          } finally {
            span.end();
          }

          throw error;
        }
      }),
    );
  };

  return traced as unknown as F;
}
