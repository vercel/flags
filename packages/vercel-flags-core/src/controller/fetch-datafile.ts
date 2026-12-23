import { version } from '../../package.json';
import type { BundledDefinitions } from '../types';
import {
  SNAPSHOT_TAG_HEADER,
  SnapshotIntegrityError,
  verifyTransportSnapshot,
} from '../utils/snapshot-tag';
import {
  type Auth,
  authHeaders,
  OidcTokenError,
  unauthorizedMessage,
} from './auth';
import { debug } from './debug';

export const DEFAULT_FETCH_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ATTEMPTS = 3;

class DatafileHttpError extends Error {
  constructor(
    readonly status: number,
    statusText: string,
  ) {
    super(`Failed to fetch data: ${statusText}`);
  }

  get retryable(): boolean {
    return this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

/**
 * Fetches the datafile with one deadline covering authentication, retries and
 * body parsing. Cancellation also settles transports that ignore the signal.
 */
export async function fetchDatafile(options: {
  clientName?: string;
  host: string;
  auth: Auth;
  fetch: typeof globalThis.fetch;
  signal?: AbortSignal;
  /** Total attempts, including the initial request. Defaults to three. */
  maxAttempts?: number;
}): Promise<BundledDefinitions> {
  options.signal?.throwIfAborted();
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('maxAttempts must be a positive integer');
  }
  debug(options.clientName, 'datafile.fetch.start', () => ({
    maxAttempts,
    timeoutMs: DEFAULT_FETCH_TIMEOUT_MS,
  }));

  const controller = new AbortController();
  const { signal } = controller;
  let rejectAbort!: (reason: unknown) => void;
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  const onAbort = () => rejectAbort(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  const onExternalAbort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timeoutId = setTimeout(() => {
    debug(options.clientName, 'datafile.fetch.timeout', () => ({
      timeoutMs: DEFAULT_FETCH_TIMEOUT_MS,
    }));
    controller.abort(
      new Error('@vercel/flags-core: Datafile fetch deadline exceeded'),
    );
  }, DEFAULT_FETCH_TIMEOUT_MS);
  let delay: ReturnType<typeof setTimeout> | undefined;

  const fetchAttempt = async (attempt: number): Promise<BundledDefinitions> => {
    debug(options.clientName, 'datafile.fetch.attempt', () => ({
      attempt,
      maxAttempts,
    }));
    const token = await options.auth.resolveToken().catch((error) => {
      debug(options.clientName, 'datafile.auth.failed', () => ({ attempt }));
      throw error;
    });
    signal.throwIfAborted();
    const res = await options.fetch(`${options.host}/v1/datafile`, {
      headers: {
        ...authHeaders(token, options.auth.sourceProjectId),
        'User-Agent': `VercelFlagsCore/${version}`,
        ...(process.env.VERCEL_ENV
          ? { 'X-Vercel-Env': process.env.VERCEL_ENV }
          : null),
      },
      signal,
    });
    signal.throwIfAborted();
    debug(options.clientName, 'datafile.fetch.response', () => ({
      attempt,
      status: res.status,
    }));
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      throw new DatafileHttpError(
        res.status,
        res.status === 401 && options.auth.sourceProjectId
          ? unauthorizedMessage(options.auth.sourceProjectId)
          : res.statusText,
      );
    }

    // The body is unchanged; the tag only travels in a response header. A
    // tagged snapshot is verified against its content before anything stores
    // it; a corrupt one fails the fetch and is never stripped and kept.
    const snapshot = await verifyTransportSnapshot(
      (await res.json()) as BundledDefinitions,
      res.headers?.get(SNAPSHOT_TAG_HEADER),
    );
    signal.throwIfAborted();
    if (snapshot.state === 'corrupt') {
      throw new SnapshotIntegrityError(snapshot.reason);
    }
    const data = snapshot.data;
    debug(options.clientName, 'datafile.fetch.complete', () => ({
      attempt,
      projectId: data.projectId,
      revision: data.revision,
      configUpdatedAt: Number(data.configUpdatedAt),
    }));
    return data;
  };

  try {
    for (let attempt = 0; ; attempt++) {
      if (attempt > 0) {
        await Promise.race([
          new Promise<void>((resolve) => {
            delay = setTimeout(resolve, 100 * 2 ** (attempt - 1));
          }),
          aborted,
        ]);
      }
      signal.throwIfAborted();
      try {
        return await Promise.race([fetchAttempt(attempt + 1), aborted]);
      } catch (error) {
        signal.throwIfAborted();
        if (
          attempt === maxAttempts - 1 ||
          (error instanceof DatafileHttpError && !error.retryable) ||
          // Retrying will not produce a token that is not there.
          error instanceof OidcTokenError
        ) {
          throw error instanceof Error
            ? error
            : new Error('Unknown fetch error');
        }
        debug(options.clientName, 'datafile.fetch.retry', () => ({
          nextAttempt: attempt + 2,
          delayMs: 100 * 2 ** attempt,
          status: error instanceof DatafileHttpError ? error.status : undefined,
        }));
      }
    }
  } catch (error) {
    if (signal.aborted) {
      debug(options.clientName, 'datafile.fetch.aborted', () => ({
        // The internal deadline aborts too; only the caller's signal is external.
        reason: options.signal?.aborted ? 'external' : 'timeout',
      }));
    } else {
      debug(options.clientName, 'datafile.fetch.failed', () => ({
        status: error instanceof DatafileHttpError ? error.status : undefined,
      }));
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    clearTimeout(delay);
    signal.removeEventListener('abort', onAbort);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}
