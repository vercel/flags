import { version } from '../../package.json';
import type { BundledDefinitions } from '../types';
import { isBun } from '../utils/runtime';
import { sleep } from '../utils/sleep';
import {
  grantsSnapshotTags,
  isSnapshotTag,
  SNAPSHOT_TAG_CAPABILITY,
  SNAPSHOT_TAG_HEADER,
  STREAM_CAPABILITIES_HEADER,
  verifyTransportSnapshot,
} from '../utils/snapshot-tag';
import { authHeaders, unauthorizedMessage } from './auth';
import { debug } from './debug';

export type PrimedMessage = {
  type: 'primed';
  revision: number;
  projectId: string;
  environment: string;
  /** Tag of the pod's snapshot. Only present when the server granted snapshot tags. */
  snapshotTag?: string;
};

export type StreamMessage =
  | { type: 'datafile'; snapshotTag?: unknown; data: BundledDefinitions }
  | PrimedMessage
  | { type: 'ping' };

const MAX_RETRY_COUNT = 15;
const BASE_RETRY_DELAY_MS = 1000;
const MAX_RETRY_DELAY_MS = 60_000;
export const PING_MS = 30_000;
export const PING_TIMEOUT_MS = PING_MS * 3;
const PING_TIMEOUT = new Error('stream: ping timeout');
const RECONNECT_REQUESTED = new Error('stream: reconnect requested');

function backoff(retryCount: number): number {
  if (retryCount === 1) return 0;
  const delay = Math.min(
    BASE_RETRY_DELAY_MS * 2 ** (retryCount - 2),
    MAX_RETRY_DELAY_MS,
  );
  return delay + Math.random() * 1000;
}

export class UnauthorizedError extends Error {
  constructor(sourceProjectId?: string) {
    super(`stream: ${unauthorizedMessage(sourceProjectId)}`);
    this.name = 'UnauthorizedError';
  }
}

class TokenResolutionError extends Error {
  constructor(error: unknown) {
    super('stream: token resolution failed', { cause: error });
    this.name = 'TokenResolutionError';
  }
}

export type StreamCallbacks = {
  /**
   * Called, in message order, with a full snapshot that is legacy (untagged)
   * or whose tag was verified against its content. The call is synchronous
   * after verification and only happens while the connection is current, so
   * it never commits after an abort, stop or reconnect.
   */
  onDatafile: (data: BundledDefinitions) => boolean | undefined;
  /** A tagged full snapshot did not verify; nothing was stored or confirmed. */
  onRejectedDatafile?: (reason: string) => void;
  /**
   * `tagsGranted` is only passed when this attempt's response echoed the
   * snapshot-tag-v2 capability. Without it the server is a legacy one and the
   * message has no tag, whatever its body says. The next message is only read
   * once the returned promise settled; `isCurrent` turns false once the
   * connection was stopped, aborted or replaced.
   */
  onPrimed?: (
    message: PrimedMessage,
    tagsGranted: true | undefined,
    isCurrent: () => boolean,
  ) => undefined | Promise<boolean>;
  onPing?: () => void;
  onDisconnect?: () => void;
  onError?: (error: Error) => void;
};

export type StreamConfig = {
  clientName?: string;
  host: string;
  abortController: AbortController;
  fetch?: typeof globalThis.fetch;
  /** Returns the current revision number to send as X-Revision header */
  revision?: () => number | undefined;
  /** Returns the tag of the held data; sent only together with a revision. */
  snapshotTag?: () => string | undefined;
  resolveToken: () => Promise<string>;
  /** Sent as X-Vercel-Flags-Project-Id when reading another project's flags */
  sourceProjectId?: string;
  /**
   * Called with a function that ends the current connection and reconnects
   * immediately, or with undefined while no connection is open. Not an error:
   * it is no disconnect and does not count as a retry.
   */
  onReconnectControl?: (reconnect: (() => void) | undefined) => void;
};

/**
 * Connects to the flags stream endpoint and handles reconnection with backoff.
 * Resolves when the first datafile message is received.
 * Rejects if the connection fails before receiving any data.
 */
export async function connectStream(
  config: StreamConfig,
  callbacks: StreamCallbacks,
): Promise<void> {
  const { host, abortController, fetch: fetchFn = globalThis.fetch } = config;
  const {
    onDatafile,
    onRejectedDatafile,
    onPrimed,
    onPing,
    onDisconnect,
    onError,
  } = callbacks;
  let retryCount = 0;
  let lastAttemptTime = 0;

  const reportError = (error: unknown): void => {
    // Deliberate shutdown must not start a stale-if-error deadline.
    if (abortController.signal.aborted) return;
    onError?.(
      error instanceof Error
        ? error
        : new Error('Unknown stream error', { cause: error }),
    );
  };

  let resolveInit: () => void;
  let rejectInit: (error: unknown) => void;
  const initPromise = new Promise<void>((resolve, reject) => {
    resolveInit = resolve;
    rejectInit = reject;
  });

  void (async () => {
    let initialDataReceived = false;
    let lastError: unknown;

    while (!abortController.signal.aborted) {
      if (retryCount > MAX_RETRY_COUNT) {
        debug(config.clientName, 'stream.retries.exhausted', () => ({
          retryCount,
        }));
        console.error(
          '@vercel/flags-core: Max retry count exceeded',
          lastError ?? 'stream closed repeatedly without an error',
        );
        if (!initialDataReceived) {
          rejectInit!(
            new Error('stream: max retry count exceeded before receiving data'),
          );
        }
        // Silent reconnects may exhaust retries without an earlier disconnect.
        reportError(new Error('stream: max retry count exceeded'));
        onDisconnect?.();
        abortController.abort();
        break;
      }

      // Per-connection abort controller — allows ping timeout to abort a single
      // connection without stopping the entire retry loop.
      const connectionAbort = new AbortController();
      const onMainAbort = (): void => connectionAbort.abort();
      abortController.signal.addEventListener('abort', onMainAbort, {
        once: true,
      });

      config.onReconnectControl?.(() =>
        connectionAbort.abort(RECONNECT_REQUESTED),
      );

      let pingTimeoutId: ReturnType<typeof setTimeout> | undefined;
      const resetPingTimeout = (): void => {
        if (pingTimeoutId !== undefined) clearTimeout(pingTimeoutId);
        if (!initialDataReceived) return;
        pingTimeoutId = setTimeout(() => {
          debug(config.clientName, 'stream.ping.timeout', () => ({
            timeoutMs: PING_TIMEOUT_MS,
          }));
          lastError = PING_TIMEOUT;
          connectionAbort.abort(PING_TIMEOUT);
        }, PING_TIMEOUT_MS);
      };

      try {
        debug(config.clientName, 'stream.connect', () => ({ retryCount }));
        lastAttemptTime = Date.now();
        const token = await config.resolveToken().catch((error) => {
          debug(config.clientName, 'stream.auth.failed');
          throw new TokenResolutionError(error);
        });
        const headers: Record<string, string> = {
          ...authHeaders(token, config.sourceProjectId),
          'User-Agent': `VercelFlagsCore/${version}`,
          'X-Retry-Attempt': String(retryCount),
          [STREAM_CAPABILITIES_HEADER]: SNAPSHOT_TAG_CAPABILITY,
        };
        // The stream is long-lived NDJSON; the server flushes the compressor
        // after every message. Bun's fetch negotiates br/gzip by default but
        // its streaming decoder withholds small decoded output until more
        // compressed input arrives, so a small first datafile never surfaces
        // and init times out. Request an uncompressed body on Bun; the stream
        // carries one datafile plus tiny pings, so compression gains little.
        // See https://github.com/oven-sh/bun/issues/41439
        if (isBun()) {
          headers['Accept-Encoding'] = 'identity';
        }
        const vercelEnv = process.env.VERCEL_ENV;
        if (vercelEnv) {
          headers['X-Vercel-Env'] = vercelEnv;
        }
        const revision = config.revision?.();
        if (revision !== undefined) {
          headers['X-Revision'] = String(revision);
          const heldTag = config.snapshotTag?.();
          if (isSnapshotTag(heldTag)) {
            headers[SNAPSHOT_TAG_HEADER] = heldTag;
          }
        }
        const response = await fetchFn(`${host}/v1/stream`, {
          headers,
          signal: connectionAbort.signal,
        });

        debug(config.clientName, 'stream.response', () => ({
          status: response.status,
          revision,
        }));
        if (!response.ok && response.status === 401) {
          const error = new UnauthorizedError(config.sourceProjectId);
          reportError(error);
          if (!initialDataReceived) {
            rejectInit!(error);
          }
          onDisconnect?.();
          abortController.abort(error);
          break;
        }

        if (!response.ok) {
          throw new Error(`stream was not ok: ${response.status}`);
        }

        if (!response.body) {
          throw new Error('stream body was not present');
        }

        // Granted per attempt: a reconnect may reach another server version.
        const tagsGranted = grantsSnapshotTags(
          response.headers?.get(STREAM_CAPABILITIES_HEADER),
        );
        const isCurrent = (): boolean =>
          !abortController.signal.aborted && !connectionAbort.signal.aborted;

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const bufferChunks: string[] = [];

        // Allow the ping timeout (or main abort) to cancel the reader,
        // which breaks the read loop immediately even on a zombie connection.
        const onConnectionAbort = (): void => {
          reader.cancel().catch(() => {});
        };
        connectionAbort.signal.addEventListener('abort', onConnectionAbort, {
          once: true,
        });
        // Replacement connections also need a watchdog before their first message.
        resetPingTimeout();

        try {
          while (true) {
            const { done, value: chunk } = await reader.read();
            if (done || connectionAbort.signal.aborted) {
              break;
            }

            bufferChunks.push(decoder.decode(chunk, { stream: true }));
            const combined = bufferChunks.join('');
            bufferChunks.length = 0;
            const lines = combined.split('\n');
            bufferChunks.push(lines.pop()!);

            for (const line of lines) {
              if (line === '') continue;
              // Nothing after a requested reconnect may confirm the cached data.
              if (connectionAbort.signal.aborted) break;

              let message: StreamMessage;
              try {
                message = JSON.parse(line) as StreamMessage;
              } catch {
                console.warn(
                  '@vercel/flags-core: Failed to parse stream message, skipping',
                );
                continue;
              }

              if (message.type === 'datafile') {
                // A flag flip may introduce a tagged broadcast even on a
                // legacy handshake. Verify every v2 envelope before storing.
                let snapshot: Awaited<
                  ReturnType<typeof verifyTransportSnapshot<BundledDefinitions>>
                >;
                try {
                  snapshot = await verifyTransportSnapshot(
                    message.data,
                    message.snapshotTag,
                  );
                } catch (error) {
                  snapshot = {
                    state: 'corrupt',
                    reason:
                      error instanceof Error
                        ? error.message
                        : 'snapshot verification failed',
                  };
                }
                // The connection may have ended while the digest was pending.
                if (!isCurrent()) {
                  break;
                }
                if (snapshot.state === 'corrupt') {
                  const { reason } = snapshot;
                  debug(config.clientName, 'stream.datafile.rejected', () => ({
                    reason,
                  }));
                  // No init, no retry reset: a corrupt snapshot proves nothing.
                  onRejectedDatafile?.(reason);
                  continue;
                }
                if (onDatafile(snapshot.data) === false) {
                  continue;
                }
                retryCount = 0;
                if (!initialDataReceived) {
                  initialDataReceived = true;
                  resolveInit!();
                }
                resetPingTimeout();
              }

              // Primed means the server confirmed our revision is current,
              // so no full datafile is needed. Treat it like initial data
              // for init resolution purposes.
              if (message.type === 'primed') {
                const { snapshotTag: primedTag, ...primed } = message;
                if (tagsGranted) {
                  const accepted = await onPrimed?.(
                    isSnapshotTag(primedTag)
                      ? { ...primed, snapshotTag: primedTag }
                      : primed,
                    true,
                    isCurrent,
                  );
                  if (!isCurrent() || accepted === false) {
                    continue;
                  }
                } else {
                  // Legacy servers: no tag, whatever the message claims.
                  await onPrimed?.(primed, undefined, isCurrent);
                }
                if (abortController.signal.aborted) {
                  break;
                }
                retryCount = 0;
                if (!initialDataReceived) {
                  initialDataReceived = true;
                  resolveInit!();
                }
                resetPingTimeout();
              }

              // Pings prove the connection is alive — reset retry count
              // once initial data has been received
              if (message.type === 'ping' && initialDataReceived) {
                onPing?.();
                retryCount = 0;
                resetPingTimeout();
              }
            }
          }
        } finally {
          connectionAbort.signal.removeEventListener(
            'abort',
            onConnectionAbort,
          );
        }

        // Stream ended normally (server closed connection) - reconnect
        clearTimeout(pingTimeoutId);
        abortController.signal.removeEventListener('abort', onMainAbort);
        config.onReconnectControl?.(undefined);
        if (
          !abortController.signal.aborted &&
          connectionAbort.signal.reason === RECONNECT_REQUESTED
        ) {
          debug(config.clientName, 'stream.reconnect', () => ({
            retryCount,
            delayMs: 0,
            reason: 'reconnect-requested',
          }));
          continue;
        }
        if (!abortController.signal.aborted) {
          // A suspended runtime can resume with an overdue heartbeat timer.
          // Renew the transport internally, without triggering source fallback.
          if (connectionAbort.signal.reason !== PING_TIMEOUT) {
            onDisconnect?.();
          }
          retryCount++;
          const elapsed = Date.now() - lastAttemptTime;
          const minGap = Math.max(0, BASE_RETRY_DELAY_MS - elapsed);
          const delayMs = Math.max(backoff(retryCount), minGap);
          debug(config.clientName, 'stream.reconnect', () => ({
            retryCount,
            delayMs,
            reason:
              connectionAbort.signal.reason === PING_TIMEOUT
                ? 'ping-timeout'
                : 'connection-closed',
          }));
          await sleep(delayMs);
          continue;
        }
      } catch (error) {
        clearTimeout(pingTimeoutId);
        abortController.signal.removeEventListener('abort', onMainAbort);
        config.onReconnectControl?.(undefined);
        if (abortController.signal.aborted) {
          break;
        }
        if (connectionAbort.signal.reason === RECONNECT_REQUESTED) {
          continue;
        }
        // A heartbeat timeout renews the transport; it is not service failure evidence.
        if (connectionAbort.signal.reason !== PING_TIMEOUT) {
          reportError(error);
        }
        if (error instanceof TokenResolutionError && !initialDataReceived) {
          rejectInit!(error.cause);
          abortController.abort(error.cause);
          break;
        }
        // Ping timeout aborts only the per-connection controller; this is
        // an expected reconnect, not a real error. Stay silent on retryable
        // failures too — the error is only logged once retries are exhausted.
        if (connectionAbort.signal.reason !== PING_TIMEOUT) {
          lastError = error;
          onDisconnect?.();
        }
        retryCount++;
        const elapsed = Date.now() - lastAttemptTime;
        const minGap = Math.max(0, BASE_RETRY_DELAY_MS - elapsed);
        const delayMs = Math.max(backoff(retryCount), minGap);
        debug(config.clientName, 'stream.reconnect', () => ({
          retryCount,
          delayMs,
          reason:
            connectionAbort.signal.reason === PING_TIMEOUT
              ? 'ping-timeout'
              : 'connection-error',
        }));
        await sleep(delayMs);
      }
    }

    // Reject the init promise if the loop exited without receiving data
    // (e.g. aborted externally before any data arrived)
    if (!initialDataReceived) {
      rejectInit!(new Error('stream: aborted before receiving data'));
    }
  })();

  return initPromise;
}
