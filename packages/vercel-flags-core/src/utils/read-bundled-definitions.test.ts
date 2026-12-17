import { createHash } from 'node:crypto';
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

  describe('sdk-key lookups', () => {
    const sdkAuth: Auth = {
      sdkKey: 'vf_server_abc',
      resolveToken: () => Promise.resolve('vf_server_abc'),
      getStaticBundledDefinitionsLookup: () => undefined,
      resolveBundledDefinitionsLookup: () =>
        Promise.resolve({ type: 'sdk-key', sdkKey: 'vf_server_abc' }),
    };

    it('reads the plain key of older bundles first, then the key hash', async () => {
      const plain = { projectId: 'p', environment: 'production' };
      const hashed = { projectId: 'q', environment: 'production' };
      const hash = createHash('sha256').update('vf_server_abc').digest('hex');
      const get = vi.fn((key: string) =>
        key === 'vf_server_abc' ? plain : key === hash ? hashed : null,
      );
      vi.doMock('@vercel/flags-definitions', () => ({ get }));
      const { readBundledDefinitions } = await import(
        './read-bundled-definitions'
      );
      await expect(readBundledDefinitions(sdkAuth)).resolves.toEqual({
        definitions: plain,
        state: 'ok',
      });

      get.mockImplementation((key: string) => (key === hash ? hashed : null));
      await expect(readBundledDefinitions(sdkAuth)).resolves.toEqual({
        definitions: hashed,
        state: 'ok',
      });
    });

    it('reports a missing entry', async () => {
      vi.doMock('@vercel/flags-definitions', () => ({ get: () => null }));
      const { readBundledDefinitions } = await import(
        './read-bundled-definitions'
      );
      await expect(readBundledDefinitions(sdkAuth)).resolves.toEqual({
        definitions: null,
        state: 'missing-entry',
      });
    });
  });

  describe('project-id lookups', () => {
    const bundled = (overrides: Record<string, unknown> = {}) => ({
      projectId: 'prj_test',
      environment: 'production',
      definitions: {},
      configUpdatedAt: 1,
      digest: 'digest',
      revision: 1,
      ...overrides,
    });

    async function read(
      entries: Record<string, unknown>,
      // null: the process cannot tell its environment
      environment: string | null = 'production',
    ) {
      const get = vi.fn((key: string) => entries[key] ?? null);
      vi.doMock('@vercel/flags-definitions', () => ({ get }));
      const oidcAuth: Auth = {
        resolveToken: () => Promise.resolve('token'),
        getStaticBundledDefinitionsLookup: () => undefined,
        resolveBundledDefinitionsLookup: () =>
          Promise.resolve({
            type: 'project-id',
            projectId: 'prj_test',
            environment: environment ?? undefined,
          }),
      };
      const { readBundledDefinitions } = await import(
        './read-bundled-definitions'
      );
      return { result: await readBundledDefinitions(oidcAuth), get };
    }

    it('reads the entry keyed by project id and environment', async () => {
      const definitions = bundled();
      const { result, get } = await read({
        'prj_test:production': definitions,
      });
      expect(result).toEqual({ definitions, state: 'ok' });
      expect(get).toHaveBeenCalledWith('prj_test:production');
    });

    it('does not read another environment of the same project', async () => {
      const { result } = await read(
        {
          'prj_test:production': bundled(),
        },
        'development',
      );
      expect(result).toEqual({ definitions: null, state: 'missing-entry' });
    });

    it('accepts a legacy entry of the same project and environment', async () => {
      const definitions = bundled();
      const { result, get } = await read({ prj_test: definitions });
      expect(result).toEqual({ definitions, state: 'ok' });
      expect(get).toHaveBeenCalledWith('prj_test');
    });

    it('rejects a legacy entry of another environment', async () => {
      const { result } = await read(
        { prj_test: bundled({ environment: 'production' }) },
        'development',
      );
      expect(result).toEqual({ definitions: null, state: 'missing-entry' });
    });

    it('reads the project entry of any environment when the environment is unknown', async () => {
      const definitions = bundled({ environment: 'preview' });
      const { result, get } = await read(
        { prj_test: definitions, 'prj_test:preview': definitions },
        null,
      );
      expect(result).toEqual({ definitions, state: 'ok' });
      expect(get).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith('prj_test');
    });

    it('rejects a legacy entry of another project', async () => {
      const { result } = await read({
        prj_test: bundled({ projectId: 'prj_other' }),
      });
      expect(result).toEqual({ definitions: null, state: 'missing-entry' });
    });

    it('rejects a new-key entry whose identity does not match', async () => {
      const { result } = await read({
        'prj_test:production': bundled({ environment: 'preview' }),
        prj_test: bundled(),
      });
      expect(result).toEqual({ definitions: null, state: 'missing-entry' });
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
