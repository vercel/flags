import type { DatafileInput } from '../types';
import type { PatchMessage } from './apply-patch';
import type { CacheAssessment, CacheMetadata } from './datafile-cache';
import { debug } from './debug';
import type { NormalizedOptions } from './normalized-options';
import {
  connectStream,
  PING_MS,
  type PrimedMessage,
} from './stream-connection';
import { TypedEmitter } from './typed-emitter';

/** Pings arrive every 30s; data older than one missed ping is reported stale. */
export const STREAM_FRESH_MS = PING_MS * 2;

export type StreamSourceEvents = {
  data: (data: DatafileInput) => void;
  primed: (message: PrimedMessage) => void;
  ping: () => void;
  connected: () => void;
  disconnected: () => void;
  error: (error: Error) => void;
  /**
   * The connection loop gave up (retries exhausted, 401, or token failure).
   * Carries the 401 or token error when that is why it gave up.
   */
  exhausted: (reason: unknown) => void;
};

/**
 * Manages a streaming connection to the flags service.
 * Wraps connectStream() and emits typed events.
 */
export class StreamSource extends TypedEmitter<StreamSourceEvents> {
  private options: NormalizedOptions;
  private revision: () => number | undefined;
  private abortController: AbortController | undefined;
  private promise: Promise<void> | undefined;
  /** Reconnects the current connection immediately, while one is open. */
  private reconnect: (() => void) | undefined;
  /** While set, connections send no X-Revision, so the server sends a full datafile. */
  private revisionWithheld = false;

  /** Applies a patch to the held datafile; returns false when it does not fit. */
  private applyPatch: ((message: PatchMessage) => boolean) | undefined;

  constructor(
    options: NormalizedOptions,
    revision: () => number | undefined,
    applyPatch?: (message: PatchMessage) => boolean,
  ) {
    super();
    this.options = options;
    this.revision = revision;
    this.applyPatch = applyPatch;
  }

  /** Age after which reads report the cache as stale. */
  get staleAfterMs(): number {
    return STREAM_FRESH_MS;
  }

  /** The connection loop is connecting or connected; false once it gave up or was stopped. */
  get active(): boolean {
    return this.abortController !== undefined;
  }

  assess = ({ ageMs }: Pick<CacheMetadata, 'ageMs'>): CacheAssessment => {
    if (ageMs === Infinity) {
      // Nothing has confirmed this entry yet; keep serving it until the stream does.
      return { status: 'unknown' };
    }
    if (ageMs <= this.staleAfterMs) {
      return { status: 'fresh' };
    }
    // The stream recovers on its own (ping watchdog, reconnects, fallback when
    // it gives up), so silence never makes a read wait; it only labels the data.
    return { status: 'stale' };
  };

  /**
   * Start the stream connection.
   * Returns a promise that resolves when the first datafile or primed message arrives.
   * If already started, returns the existing promise.
   */
  start(): Promise<void> {
    if (this.promise) return this.promise;

    debug(this.options.clientName, 'stream.start', () => ({
      revision: this.revision(),
      staleAfterMs: this.staleAfterMs,
    }));
    const abortController = new AbortController();
    this.abortController = abortController;

    // Clear cached state when the stream terminates so that a subsequent
    // start() call creates a fresh connection instead of returning a stale
    // resolved promise. stop() clears the fields first, so reaching this
    // listener with them still set means the connection loop gave up itself.
    abortController.signal.addEventListener(
      'abort',
      () => {
        if (this.abortController === abortController) {
          this.promise = undefined;
          this.abortController = undefined;
          this.emit('exhausted', abortController.signal.reason);
        }
      },
      { once: true },
    );

    try {
      const promise = connectStream(
        {
          host: this.options.host,
          clientName: this.options.clientName,
          resolveToken: () => this.options.auth.resolveToken(),
          sourceProjectId: this.options.auth.sourceProjectId,
          abortController,
          fetch: this.options.fetch,
          revision: () => (this.revisionWithheld ? undefined : this.revision()),
          onReconnectControl: (reconnect) => {
            // A stopped connection ends asynchronously and must not clear the
            // control of the connection that replaced it.
            if (this.abortController === abortController) {
              this.reconnect = reconnect;
            }
          },
        },
        {
          onDatafile: (newData) => {
            this.emit('data', newData);
            // The datafile is stored by now, so revisions are trustworthy again.
            this.revisionWithheld = false;
            this.emit('connected');
          },
          onPrimed: (message) => {
            this.emit('primed', message);
            this.emit('connected');
          },
          onPatch: (message) => {
            // Without a handler no datafile can be patched.
            const applied = this.applyPatch?.(message) ?? false;
            if (!applied) {
              if (!this.reconnectWithoutRevision('patch-not-applied')) {
                // Already waiting for a full datafile, or not connected to
                // reconnect: this patch is dropped, the next datafile fixes it.
                debug(this.options.clientName, 'stream.patch.dropped', () => ({
                  revisionWithheld: this.revisionWithheld,
                }));
              }
              return false;
            }
            // Like a datafile: it was stored, so revisions are trustworthy again.
            this.revisionWithheld = false;
            this.emit('connected');
            return true;
          },
          onPing: () => this.emit('ping'),
          onDisconnect: () => {
            this.emit('disconnected');
          },
          onError: (error) => {
            this.emit('error', error);
          },
        },
      );

      this.promise = promise;
      return promise;
    } catch (error) {
      this.promise = undefined;
      this.abortController = undefined;
      throw error;
    }
  }

  /**
   * Used when the base the stream was told about is not what the server
   * thinks (a `primed` message for another project or environment, or a
   * `patch` that does not fit the held datafile): reconnects once, immediately, without the
   * X-Revision header, so the server sends a full datafile. Revisions stay
   * withheld until a datafile from the stream was stored, so this cannot
   * loop. Returns false when it is already in effect or there is no
   * connection to renew.
   */
  reconnectWithoutRevision(reason: string): boolean {
    if (this.revisionWithheld || !this.reconnect) return false;
    debug(this.options.clientName, 'stream.reconnect.without-revision', () => ({
      reason,
    }));
    this.revisionWithheld = true;
    this.reconnect();
    return true;
  }

  /**
   * Stop the stream connection.
   */
  stop(): void {
    this.revisionWithheld = false;
    this.reconnect = undefined;
    if (this.abortController) {
      debug(this.options.clientName, 'stream.stop');
    }
    const abortController = this.abortController;
    this.abortController = undefined;
    this.promise = undefined;
    abortController?.abort();
  }
}
