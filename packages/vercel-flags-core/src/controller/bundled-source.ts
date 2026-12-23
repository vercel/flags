import { FallbackEntryNotFoundError, FallbackNotFoundError } from '../errors';
import type {
  BundledDefinitions,
  BundledDefinitionsResult,
  DatafileInput,
} from '../types';
import type { readBundledDefinitions } from '../utils/read-bundled-definitions';
import {
  claimsSnapshotTagV2,
  SnapshotIntegrityError,
  verifyTransportSnapshot,
} from '../utils/snapshot-tag';
import type { Auth } from './auth';

/**
 * Manages loading of bundled flag definitions.
 * Wraps readBundledDefinitions() with caching.
 */
export class BundledSource {
  private promise: Promise<BundledDefinitionsResult> | undefined;

  constructor(
    private options: {
      auth: Auth;
      readBundledDefinitions: typeof readBundledDefinitions;
    },
  ) {}

  /**
   * Load bundled definitions.
   * Throws if bundled definitions are not available.
   */
  async load(): Promise<DatafileInput> {
    const result = await this.getResult();

    if (result.state === 'ok' && result.definitions) {
      return result.definitions;
    }

    throw new Error(
      '@vercel/flags-core: No flag definitions available. ' +
        'Bundled definitions not found.',
    );
  }

  /**
   * Get the raw BundledDefinitions (for getFallbackDatafile).
   * Throws typed errors if not available.
   */
  async getRaw(): Promise<BundledDefinitions> {
    const result = await this.getResult();

    switch (result.state) {
      case 'ok':
        return result.definitions;
      case 'missing-file':
        throw new FallbackNotFoundError();
      case 'missing-entry':
        throw new FallbackEntryNotFoundError();
      case 'unexpected-error':
        throw new Error(
          '@vercel/flags-core: Failed to read bundled definitions: ' +
            String(result.error),
        );
    }
  }

  /**
   * Check if bundled definitions loaded successfully (without throwing).
   */
  async tryLoad(): Promise<DatafileInput | undefined> {
    const result = await this.getResult();
    if (result?.state === 'ok' && result.definitions) {
      return result.definitions;
    }
    return undefined;
  }

  /**
   * Starts reading bundled definitions without waiting for the result.
   */
  preload(): void {
    // Callers that await the result later still see the rejection.
    this.getResult().catch(() => {});
  }

  private getResult(): Promise<BundledDefinitionsResult> {
    if (!this.promise) {
      this.promise = this.readVerified();
    }
    return this.promise;
  }

  /**
   * Bundled data that claims a v2 snapshot tag is verified against its content
   * before it is trusted. Corrupt data is treated as an unexpected error, so
   * it is skipped rather than served with its tag stripped. Legacy (untagged
   * or older-tag) data is not hashed.
   */
  private async readVerified(): Promise<BundledDefinitionsResult> {
    const result = await this.options.readBundledDefinitions(this.options.auth);
    if (result.state !== 'ok' || !result.definitions) {
      return result;
    }
    const tag = result.definitions.snapshotTag;
    if (!claimsSnapshotTagV2(tag)) {
      return result;
    }
    try {
      const snapshot = await verifyTransportSnapshot(result.definitions, tag);
      if (snapshot.state === 'corrupt') {
        return {
          definitions: null,
          state: 'unexpected-error',
          error: new SnapshotIntegrityError(snapshot.reason),
        };
      }
    } catch (error) {
      return { definitions: null, state: 'unexpected-error', error };
    }
    return result;
  }
}
