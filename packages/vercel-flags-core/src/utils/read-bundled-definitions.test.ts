import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Auth } from '../controller/auth';

// The readBundledDefinitions function uses dynamic import which is hard to mock.
// Instead, we test the behavior indirectly through the Controller
// which already mocks readBundledDefinitions.
// Here we just test the function interface and basic behavior.

describe('readBundledDefinitions', () => {
  const originalEnv = process.env;
  const auth: Auth = {
    sdkKey: 'test-id',
    resolveToken: () => Promise.resolve('test-id'),
    getStaticBundledDefinitionsLookup: () => undefined,
    resolveBundledDefinitionsLookup: () =>
      Promise.resolve({ type: 'sdk-key', sdkKey: 'test-id' }),
  };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('should be a function that returns a promise', async () => {
    const { readBundledDefinitions } = await import(
      './read-bundled-definitions'
    );

    // The function should exist and return a promise
    expect(typeof readBundledDefinitions).toBe('function');

    // Calling it should return a promise (will likely fail since the module doesn't exist)
    const result = readBundledDefinitions(auth);
    expect(result).toBeInstanceOf(Promise);

    // The result should have the expected shape
    const resolved = await result;
    expect(resolved).toHaveProperty('state');
    expect(resolved).toHaveProperty('definitions');
  });

  it('should return missing-file or unexpected-error when module does not exist', async () => {
    const { readBundledDefinitions } = await import(
      './read-bundled-definitions'
    );

    const result = await readBundledDefinitions(auth);

    // Since @vercel/flags-definitions/definitions.json doesn't exist in test env,
    // it should return either missing-file or unexpected-error
    expect(['missing-file', 'unexpected-error']).toContain(result.state);
    expect(result.definitions).toBeNull();
  });

  it('should return missing-file when the bundled definitions module has no get export', async () => {
    vi.doMock('@vercel/flags-definitions', () => ({ get: undefined }));

    const { readBundledDefinitions } = await import(
      './read-bundled-definitions'
    );

    const result = await readBundledDefinitions(auth);

    expect(result).toEqual({
      definitions: null,
      state: 'missing-file',
    });
  });

  it('should read OIDC bundled definitions by project id', async () => {
    const definitions = {
      projectId: 'prj_test',
      environment: 'production',
      definitions: {},
      configUpdatedAt: 1,
      digest: 'digest',
      revision: 1,
    };
    const get = vi.fn((key: string) =>
      key === 'prj_test' ? definitions : null,
    );
    vi.doMock('@vercel/flags-definitions', () => ({ get }));

    const oidcAuth: Auth = {
      resolveToken: () => Promise.resolve('token'),
      getStaticBundledDefinitionsLookup: () => undefined,
      resolveBundledDefinitionsLookup: () =>
        Promise.resolve({ type: 'project-id', projectId: 'prj_test' }),
    };

    const { readBundledDefinitions } = await import(
      './read-bundled-definitions'
    );

    await expect(readBundledDefinitions(oidcAuth)).resolves.toEqual({
      definitions,
      state: 'ok',
    });
    expect(get).toHaveBeenCalledWith('prj_test');
  });

  describe('with getBundledDefinitions on the flags context', () => {
    const FLAGS_CONTEXT_SYMBOL = Symbol.for('@vercel/flags-context');
    const embedded = {
      projectId: 'prj_test',
      environment: 'production',
      definitions: { embedded: true },
      configUpdatedAt: 2,
      digest: 'embedded',
      revision: 2,
    };
    const fromModule = { ...embedded, definitions: { embedded: false } };
    const oidcAuth: Auth = {
      resolveToken: () => Promise.resolve('token'),
      getStaticBundledDefinitionsLookup: () => undefined,
      resolveBundledDefinitionsLookup: () =>
        Promise.resolve({ type: 'project-id', projectId: 'prj_test' }),
    };

    function setFlagsContext(
      getBundledDefinitions: (key: string) => unknown,
    ): void {
      Object.defineProperty(globalThis, FLAGS_CONTEXT_SYMBOL, {
        value: { getBundledDefinitions },
        configurable: true,
      });
    }

    afterEach(() => {
      Reflect.deleteProperty(globalThis, FLAGS_CONTEXT_SYMBOL);
    });

    it('reads the embedded datafile by project id before the module', async () => {
      const runtimeGet = vi.fn((key: string) =>
        key === 'prj_test' ? embedded : null,
      );
      setFlagsContext(runtimeGet);
      const moduleGet = vi.fn(() => fromModule);
      vi.doMock('@vercel/flags-definitions', () => ({ get: moduleGet }));

      const { readBundledDefinitions } = await import(
        './read-bundled-definitions'
      );

      await expect(readBundledDefinitions(oidcAuth)).resolves.toEqual({
        definitions: embedded,
        state: 'ok',
      });
      expect(runtimeGet).toHaveBeenCalledWith('prj_test');
      expect(moduleGet).not.toHaveBeenCalled();
    });

    it('reads the embedded datafile by the hashed SDK key', async () => {
      const hashedKey = createHash('sha256').update('test-id').digest('hex');
      const runtimeGet = vi.fn((key: string) =>
        key === hashedKey ? embedded : null,
      );
      setFlagsContext(runtimeGet);

      const { readBundledDefinitions } = await import(
        './read-bundled-definitions'
      );

      await expect(readBundledDefinitions(auth)).resolves.toEqual({
        definitions: embedded,
        state: 'ok',
      });
      expect(runtimeGet).toHaveBeenCalledWith(hashedKey);
    });

    it('falls back to the module when there is no embedded datafile', async () => {
      setFlagsContext(() => null);
      const moduleGet = vi.fn((key: string) =>
        key === 'prj_test' ? fromModule : null,
      );
      vi.doMock('@vercel/flags-definitions', () => ({ get: moduleGet }));

      const { readBundledDefinitions } = await import(
        './read-bundled-definitions'
      );

      await expect(readBundledDefinitions(oidcAuth)).resolves.toEqual({
        definitions: fromModule,
        state: 'ok',
      });
      expect(moduleGet).toHaveBeenCalledWith('prj_test');
    });

    it('uses the module when the runtime provides no lookup', async () => {
      Object.defineProperty(globalThis, FLAGS_CONTEXT_SYMBOL, {
        value: {},
        configurable: true,
      });
      const moduleGet = vi.fn(() => fromModule);
      vi.doMock('@vercel/flags-definitions', () => ({ get: moduleGet }));

      const { readBundledDefinitions } = await import(
        './read-bundled-definitions'
      );

      await expect(readBundledDefinitions(oidcAuth)).resolves.toEqual({
        definitions: fromModule,
        state: 'ok',
      });
    });
  });

  describe('with VERCEL_SNAPSHOTS_DIR', () => {
    const snapshot = {
      projectId: 'prj_test',
      environment: 'production',
      definitions: { snapshot: true },
      configUpdatedAt: 3,
      digest: 'snapshot',
      revision: 3,
    };
    const fromModule = { ...snapshot, definitions: { snapshot: false } };
    const oidcAuth: Auth = {
      resolveToken: () => Promise.resolve('token'),
      getStaticBundledDefinitionsLookup: () => undefined,
      resolveBundledDefinitionsLookup: () =>
        Promise.resolve({ type: 'project-id', projectId: 'prj_test' }),
    };
    let dir: string;

    function writeSnapshot(key: string, content: unknown): void {
      mkdirSync(join(dir, 'vercel-flags'), { recursive: true });
      writeFileSync(
        join(dir, 'vercel-flags', `${key}.json`),
        JSON.stringify(content),
      );
    }

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'flags-snapshots-'));
      process.env.VERCEL_SNAPSHOTS_DIR = dir;
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
      Reflect.deleteProperty(globalThis, Symbol.for('@vercel/flags-context'));
    });

    it('reads the snapshot by project id before the module', async () => {
      writeSnapshot('prj_test', snapshot);
      const moduleGet = vi.fn(() => fromModule);
      vi.doMock('@vercel/flags-definitions', () => ({ get: moduleGet }));

      const { readBundledDefinitions } = await import(
        './read-bundled-definitions'
      );

      await expect(readBundledDefinitions(oidcAuth)).resolves.toEqual({
        definitions: snapshot,
        state: 'ok',
      });
      expect(moduleGet).not.toHaveBeenCalled();
    });

    it('reads the snapshot by the hashed SDK key', async () => {
      writeSnapshot(
        createHash('sha256').update('test-id').digest('hex'),
        snapshot,
      );

      const { readBundledDefinitions } = await import(
        './read-bundled-definitions'
      );

      await expect(readBundledDefinitions(auth)).resolves.toEqual({
        definitions: snapshot,
        state: 'ok',
      });
    });

    it('falls back to the module when there is no snapshot', async () => {
      const moduleGet = vi.fn((key: string) =>
        key === 'prj_test' ? fromModule : null,
      );
      vi.doMock('@vercel/flags-definitions', () => ({ get: moduleGet }));

      const { readBundledDefinitions } = await import(
        './read-bundled-definitions'
      );

      await expect(readBundledDefinitions(oidcAuth)).resolves.toEqual({
        definitions: fromModule,
        state: 'ok',
      });
    });

    it('prefers the datafile embedded in the function', async () => {
      writeSnapshot('prj_test', snapshot);
      const embedded = { ...snapshot, definitions: { embedded: true } };
      Object.defineProperty(globalThis, Symbol.for('@vercel/flags-context'), {
        value: { getBundledDefinitions: () => embedded },
        configurable: true,
      });

      const { readBundledDefinitions } = await import(
        './read-bundled-definitions'
      );

      await expect(readBundledDefinitions(oidcAuth)).resolves.toEqual({
        definitions: embedded,
        state: 'ok',
      });
    });
  });

  // The detailed behavior of readBundledDefinitions is tested indirectly
  // through Controller tests which mock readBundledDefinitions.
  // Those tests cover:
  // - 'ok' state with bundled definitions
  // - 'missing-file' state
  // - 'missing-entry' state
  // - 'unexpected-error' state
  // - Build step warning behavior
});
