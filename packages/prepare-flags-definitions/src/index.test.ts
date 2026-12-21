import { readFileSync } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { version as pkgVersion } from '../package.json';
import {
  generateDefinitionsModule,
  getProjectIdFromOidcToken,
  hashSdkKey,
  prepareFlagsDefinitions,
} from './index';
import { computeSnapshotTag, verifySnapshotCandidate } from './snapshot-tag';

const FETCH_TIME = 1_700_000_000_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: FETCH_TIME });
});

afterEach(() => {
  vi.useRealTimers();
});

function createOidcToken(projectId: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString(
    'base64url',
  );
  const payload = Buffer.from(
    JSON.stringify({ project_id: projectId, exp: 4_102_444_800 }),
  ).toString('base64url');
  return `${header}.${payload}.signature`;
}

function datafileCalls(mockFetch: ReturnType<typeof vi.fn>) {
  return mockFetch.mock.calls.filter((call) =>
    String(call[0]).includes('/v1/datafile'),
  );
}

/** Answers `/connections/sources` with `sources`; everything else goes to `datafile`. */
function mockFetchWithSources(
  datafile: (url: unknown, init?: RequestInit) => Promise<unknown>,
  sources: unknown[] = [],
) {
  return vi.fn().mockImplementation((url, init) => {
    if (String(url).includes('/connections/sources')) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ data: sources }),
      });
    }
    return datafile(url, init);
  });
}

function okJson(body: unknown) {
  return () => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
}

describe('hashSdkKey', () => {
  it('returns a SHA-256 hex digest', () => {
    const hash = hashSdkKey('vf_server_test_key');
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('returns the same hash for the same input', () => {
    expect(hashSdkKey('vf_server_abc')).toBe(hashSdkKey('vf_server_abc'));
  });

  it('returns different hashes for different inputs', () => {
    expect(hashSdkKey('vf_server_abc')).not.toBe(hashSdkKey('vf_client_xyz'));
  });
});

describe('getProjectIdFromOidcToken', () => {
  it('reads the project_id claim', () => {
    expect(getProjectIdFromOidcToken(createOidcToken('prj_test'))).toBe(
      'prj_test',
    );
  });
});

describe('generateDefinitionsModule', () => {
  it('generates a valid JS module', () => {
    const result = generateDefinitionsModule(
      [{ key: 'vf_server_key1', definitions: { flag_a: { value: true } } }],
      undefined,
    );

    expect(result).toContain('const memo');
    expect(result).toContain('export function get(key)');
    expect(result).toContain('export const version');
    expect(result).toContain('vf_server_key1');
  });

  it('deduplicates identical definitions', () => {
    const sharedDef = { flag_a: { value: true } };
    const result = generateDefinitionsModule(
      [
        { key: 'vf_server_key1', definitions: sharedDef },
        { key: 'vf_client_key2', definitions: sharedDef },
      ],
      undefined,
    );

    const memoMatches = result.match(/const _d\d+ = memo/g);
    expect(memoMatches).toHaveLength(1);
  });

  it('keeps separate definitions when values differ', () => {
    const result = generateDefinitionsModule(
      [
        { key: 'vf_server_key1', definitions: { flag_a: { value: true } } },
        { key: 'vf_client_key2', definitions: { flag_b: { value: false } } },
      ],
      undefined,
    );

    const memoMatches = result.match(/const _d\d+ = memo/g);
    expect(memoMatches).toHaveLength(2);
  });

  it('maps each SDK key hash to the correct definition index', () => {
    const result = generateDefinitionsModule(
      [
        { key: 'vf_server_key1', definitions: { flag_a: true } },
        { key: 'vf_client_key2', definitions: { flag_b: false } },
      ],
      undefined,
    );

    expect(result).toContain(`${JSON.stringify('vf_server_key1')}: _d0`);
    expect(result).toContain(`${JSON.stringify('vf_client_key2')}: _d1`);
  });

  it('handles empty input', () => {
    const result = generateDefinitionsModule([], undefined);
    expect(result).toContain('const map = {');
    expect(result).toContain('export function get(key)');
  });

  it('deduplicates definitions across SDK keys and OIDC project IDs', () => {
    const sharedDef = { flag_a: { value: true } };
    const result = generateDefinitionsModule(
      [
        { key: 'vf_server_key1', definitions: sharedDef },
        { key: 'prj_test', definitions: sharedDef },
      ],
      undefined,
    );

    const memoMatches = result.match(/const _d\d+ = memo/g);
    expect(memoMatches).toHaveLength(1);
    expect(result).toContain(`${JSON.stringify('vf_server_key1')}: _d0`);
    expect(result).toContain(`${JSON.stringify('prj_test')}: _d0`);
  });
});

describe('prepareFlagsDefinitions', () => {
  it('does not embed a fetch time', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'flags-fetched-at-'));
    try {
      await prepareFlagsDefinitions({
        cwd,
        env: { FLAGS: 'vf_server_timestamp' },
        fetch: vi.fn().mockResolvedValue({
          ok: true,
          json: async () => ({
            configUpdatedAt: 123,
            fetchedAt: 456,
            definitions: {},
          }),
        }),
      });
      const url = pathToFileURL(
        join(cwd, 'node_modules/@vercel/flags-definitions/index.js'),
      ).href;
      const bundle = await import(/* @vite-ignore */ url);
      expect(bundle.get(hashSdkKey('vf_server_timestamp'))).toEqual({
        configUpdatedAt: 123,
        definitions: {},
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('returns { created: false, reason: "no-flags-entries" } when no flags auth is in env', async () => {
    const result = await prepareFlagsDefinitions({
      cwd: '/tmp/test',
      env: { SOME_VAR: 'hello' },
    });

    expect(result).toEqual({ created: false, reason: 'no-flags-entries' });
  });

  it('returns { created: true, entryCount: N } when definitions are created', async () => {
    const mockFetch = async () =>
      new Response(JSON.stringify({ flag_a: { value: true } }), {
        status: 200,
      });

    const cwd = '/tmp/test-definitions';
    const result = await prepareFlagsDefinitions({
      cwd,
      env: { FLAGS_SECRET: 'vf_server_test_key_123' },
      fetch: mockFetch,
    });

    expect(result).toEqual({ created: true, entryCount: 1 });
    const definitionsJs = await readFile(
      `${cwd}/node_modules/@vercel/flags-definitions/index.js`,
      'utf8',
    );
    expect(definitionsJs).toMatchInlineSnapshot(`
      "const memo = (fn) => { let cached; return () => (cached ??= fn()); };

      const _d0 = memo(() => JSON.parse("{\\"flag_a\\":{\\"value\\":true}}"));

      const map = {
        "faab116281fa4201059a73f3ca8b7cad7fce9e1132988008784883fa2c78d64a": _d0,
      };

      export function get(key) {
        return map[key]?.() ?? null;
      }

      export const version = "1.0.1";"
    `);
  });

  it('sends default user-agent with package version', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ flag_a: { value: true } }),
    });

    await prepareFlagsDefinitions({
      cwd: '/tmp/test-ua',
      env: { FLAGS_SECRET: 'vf_server_test_key' },
      fetch: mockFetch,
    });

    const headers = datafileCalls(mockFetch)[0]?.[1]?.headers;
    expect(headers['user-agent']).toBe(
      `@vercel/prepare-flags-definitions/${pkgVersion}`,
    );
  });

  it('appends userAgentSuffix to user-agent header', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ flag_a: { value: true } }),
    });

    await prepareFlagsDefinitions({
      cwd: '/tmp/test-ua',
      env: { FLAGS_SECRET: 'vf_client_test_key' },
      userAgentSuffix: 'vercel-cli/35.0.0',
      fetch: mockFetch,
    });

    const headers = datafileCalls(mockFetch)[0]?.[1]?.headers;
    expect(headers['user-agent']).toBe(
      `@vercel/prepare-flags-definitions/${pkgVersion} vercel-cli/35.0.0`,
    );
  });

  it('ignores third-party identifiers that start with vf_ but are not SDK keys', async () => {
    const mockFetch = vi.fn();

    const result = await prepareFlagsDefinitions({
      cwd: '/tmp/test-third-party',
      env: {
        STRIPE_FLOW_ID: 'vf_1PyHgVLpWuMxVFxAbCdEfGhIjKlMn',
        STRIPE_LIVE_ID: 'vf_live_test_12345',
        OTHER_SERVICE: 'vf_something_else',
      },
      fetch: mockFetch,
    });

    expect(result).toEqual({ created: false, reason: 'no-flags-entries' });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('extracts SDK keys from flags: connection string format', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ flag_a: { value: true } }),
    });

    const cwd = '/tmp/test-flags-format';
    const result = await prepareFlagsDefinitions({
      cwd,
      env: {
        FLAGS_CONNECTION: 'flags:sdkKey=vf_server_my_key&other=value',
      },
      fetch: mockFetch,
    });

    expect(result).toEqual({ created: true, entryCount: 1 });
    expect(datafileCalls(mockFetch)).toHaveLength(1);
    const headers = datafileCalls(mockFetch)[0]?.[1]?.headers;
    expect(headers.authorization).toBe('Bearer vf_server_my_key');
    const definitionsJs = await readFile(
      `${cwd}/node_modules/@vercel/flags-definitions/index.js`,
      'utf8',
    );
    expect(definitionsJs).toMatchInlineSnapshot(`
      "const memo = (fn) => { let cached; return () => (cached ??= fn()); };

      const _d0 = memo(() => JSON.parse("{\\"flag_a\\":{\\"value\\":true}}"));

      const map = {
        "3790790d2dc9b23c4539a9f3c49eb5820e4216daebdd7eeee9136f3ceccc31a3": _d0,
      };

      export function get(key) {
        return map[key]?.() ?? null;
      }

      export const version = "1.0.1";"
    `);
  });

  it('ignores invalid SDK keys in flags: connection string', async () => {
    const mockFetch = vi.fn();

    const result = await prepareFlagsDefinitions({
      cwd: '/tmp/test-invalid-flags',
      env: {
        FLAGS_CONNECTION: 'flags:sdkKey=vf_invalid_key&other=value',
      },
      fetch: mockFetch,
    });

    expect(result).toEqual({ created: false, reason: 'no-flags-entries' });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('embeds the sources listed by the API for the token project', async () => {
    const oidcToken = createOidcToken('prj_consumer');
    const mockFetch = mockFetchWithSources(
      (_url, init) => {
        const source = (init?.headers as Record<string, string> | undefined)?.[
          'x-vercel-flags-project-id'
        ];
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve(
              source
                ? { environment: 'preview', flag_b: { value: 'from-source' } }
                : { environment: 'production', flag_a: { value: true } },
            ),
        });
      },
      [
        { sourceProjectId: 'prj_source' },
        { sourceProjectId: 'prj_consumer' },
        { sourceProjectId: 'bad/id' },
      ],
    );

    const cwd = '/tmp/test-connected-sources-api';
    const result = await prepareFlagsDefinitions({
      cwd,
      env: { VERCEL_OIDC_TOKEN: oidcToken },
      fetch: mockFetch,
    });

    const sourcesCall = mockFetch.mock.calls.find((call) =>
      String(call[0]).includes('/connections/sources'),
    );
    expect(sourcesCall?.[1]?.headers?.authorization).toBe(
      `Bearer ${oidcToken}`,
    );
    expect(sourcesCall?.[1]?.signal).toBeInstanceOf(AbortSignal);

    expect(result).toEqual({ created: true, entryCount: 2 });
    expect(
      datafileCalls(mockFetch).map(
        (call) => call[1]?.headers?.['x-vercel-flags-project-id'],
      ),
    ).toEqual([undefined, 'prj_source']);
    const sourceCall = datafileCalls(mockFetch)[1];
    expect(sourceCall?.[1]?.headers).toMatchObject({
      authorization: `Bearer ${oidcToken}`,
      'x-vercel-flags-project-id': 'prj_source',
    });

    const definitionsJs = await readFile(
      `${cwd}/node_modules/@vercel/flags-definitions/index.js`,
      'utf8',
    );
    expect(definitionsJs).toMatchInlineSnapshot(`
      "const memo = (fn) => { let cached; return () => (cached ??= fn()); };

      const _d0 = memo(() => JSON.parse("{\\"environment\\":\\"production\\",\\"flag_a\\":{\\"value\\":true}}"));
      const _d1 = memo(() => JSON.parse("{\\"environment\\":\\"preview\\",\\"flag_b\\":{\\"value\\":\\"from-source\\"}}"));

      const map = {
        "prj_consumer": _d0,
        "prj_consumer:production": _d0,
        "prj_source": _d1,
        "prj_source:preview": _d1,
      };

      export function get(key) {
        return map[key]?.() ?? null;
      }

      export const version = "1.0.1";"
    `);
  });

  it('still embeds own definitions when the sources lookup fails', async () => {
    const mockFetch = vi.fn().mockImplementation((url) => {
      if (String(url).includes('/connections/sources')) {
        return Promise.reject(new Error('network down'));
      }
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            environment: 'production',
            flag_a: { value: true },
          }),
      });
    });

    const result = await prepareFlagsDefinitions({
      cwd: '/tmp/test-connected-sources-api-down',
      env: { VERCEL_OIDC_TOKEN: createOidcToken('prj_consumer') },
      fetch: mockFetch,
    });

    expect(result).toEqual({ created: true, entryCount: 1 });
    expect(datafileCalls(mockFetch)).toHaveLength(1);
  });

  it('skips a connected project whose datafile is unauthorized', async () => {
    const mockFetch = mockFetchWithSources(
      (_url, init) => {
        const headers = init?.headers as Record<string, string>;
        if (headers['x-vercel-flags-project-id'] === 'prj_source') {
          return Promise.resolve({
            ok: false,
            status: 401,
            statusText: 'Unauthorized',
          });
        }
        return okJson({ environment: 'production', flag_a: { value: true } })();
      },
      [{ sourceProjectId: 'prj_source' }],
    );

    const cwd = '/tmp/test-connected-source-unauthorized';
    const result = await prepareFlagsDefinitions({
      cwd,
      env: { VERCEL_OIDC_TOKEN: createOidcToken('prj_consumer') },
      fetch: mockFetch,
    });

    expect(result).toEqual({ created: true, entryCount: 2 });
    expect(datafileCalls(mockFetch)).toHaveLength(2);
    const definitionsJs = await readFile(
      `${cwd}/node_modules/@vercel/flags-definitions/index.js`,
      'utf8',
    );
    expect(definitionsJs).toContain('"prj_consumer:production": _d0');
    expect(definitionsJs).not.toContain('prj_source');
  });

  it('stores OIDC definitions under the token project_id', async () => {
    const mockFetch = mockFetchWithSources(
      okJson({ environment: 'production', flag_a: { value: true } }),
    );

    const cwd = '/tmp/test-oidc-definitions';
    const result = await prepareFlagsDefinitions({
      cwd,
      env: { VERCEL_OIDC_TOKEN: createOidcToken('prj_oidc_test') },
      fetch: mockFetch,
    });

    expect(result).toEqual({ created: true, entryCount: 1 });
    expect(datafileCalls(mockFetch)).toHaveLength(1);
    const headers = datafileCalls(mockFetch)[0]?.[1]?.headers;
    expect(headers.authorization).toBe(
      `Bearer ${createOidcToken('prj_oidc_test')}`,
    );

    const definitionsJs = await readFile(
      `${cwd}/node_modules/@vercel/flags-definitions/index.js`,
      'utf8',
    );
    expect(definitionsJs).toMatchInlineSnapshot(`
      "const memo = (fn) => { let cached; return () => (cached ??= fn()); };

      const _d0 = memo(() => JSON.parse("{\\"environment\\":\\"production\\",\\"flag_a\\":{\\"value\\":true}}"));

      const map = {
        "prj_oidc_test": _d0,
        "prj_oidc_test:production": _d0,
      };

      export function get(key) {
        return map[key]?.() ?? null;
      }

      export const version = "1.0.1";"
    `);
  });

  it('stores OIDC definitions alongside SDK Keys', async () => {
    const mockFetch = mockFetchWithSources(
      okJson({ environment: 'production', flag_a: { value: true } }),
    );

    const cwd = '/tmp/test-oidc-sdk-key-mix';
    const result = await prepareFlagsDefinitions({
      cwd,
      env: {
        VERCEL_OIDC_TOKEN: createOidcToken('prj_oidc_test'),
        FLAGS: 'vf_server_test_key_123',
      },
      fetch: mockFetch,
    });

    expect(result).toEqual({ created: true, entryCount: 2 });
    expect(datafileCalls(mockFetch)).toHaveLength(2);

    const definitionsJs = await readFile(
      `${cwd}/node_modules/@vercel/flags-definitions/index.js`,
      'utf8',
    );
    expect(definitionsJs).toMatchInlineSnapshot(`
      "const memo = (fn) => { let cached; return () => (cached ??= fn()); };

      const _d0 = memo(() => JSON.parse("{\\"environment\\":\\"production\\",\\"flag_a\\":{\\"value\\":true}}"));

      const map = {
        "faab116281fa4201059a73f3ca8b7cad7fce9e1132988008784883fa2c78d64a": _d0,
        "prj_oidc_test": _d0,
        "prj_oidc_test:production": _d0,
      };

      export function get(key) {
        return map[key]?.() ?? null;
      }

      export const version = "1.0.1";"
    `);
  });

  it('keys project entries by project id and environment, and by the bare project id for older SDKs', async () => {
    const mockFetch = mockFetchWithSources(
      (_url, init) => {
        const source = (init?.headers as Record<string, string> | undefined)?.[
          'x-vercel-flags-project-id'
        ];
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              environment: source ? 'development' : 'preview',
              flag: { value: true },
            }),
        });
      },
      [{ sourceProjectId: 'prj_source' }],
    );
    const cwd = '/tmp/test-keys-environment';
    await prepareFlagsDefinitions({
      cwd,
      env: {
        VERCEL_OIDC_TOKEN: createOidcToken('prj_consumer'),
        FLAGS: 'vf_server_test_key_123',
      },
      fetch: mockFetch,
    });

    const definitionsJs = await readFile(
      `${cwd}/node_modules/@vercel/flags-definitions/index.js`,
      'utf8',
    );
    const keys = Array.from(
      definitionsJs.matchAll(/^ {2}("[^"]+"): _d\d+,$/gm),
      (match) => JSON.parse(match[1] as string),
    ).sort();
    expect(keys).toEqual(
      [
        hashSdkKey('vf_server_test_key_123'),
        'prj_consumer',
        'prj_consumer:preview',
        'prj_source',
        'prj_source:development',
      ].sort(),
    );
    // both keys of a project share one definitions constant
    expect(definitionsJs).toMatch(
      /"prj_consumer": (_d\d+),\n {2}"prj_consumer:preview": \1,/,
    );
  });

  it('writes only the bare project key when the datafile has no string environment', async () => {
    const debug = vi.fn();
    const cwd = '/tmp/test-skip-no-environment';
    const result = await prepareFlagsDefinitions({
      cwd,
      env: {
        VERCEL_OIDC_TOKEN: createOidcToken('prj_oidc_test'),
        FLAGS: 'vf_server_test_key_123',
      },
      fetch: mockFetchWithSources(okJson({ flag_a: { value: true } })),
      output: { debug, time: (_label, promise) => promise },
    });

    expect(result).toEqual({ created: true, entryCount: 2 });
    const definitionsJs = await readFile(
      `${cwd}/node_modules/@vercel/flags-definitions/index.js`,
      'utf8',
    );
    expect(definitionsJs).toContain('"prj_oidc_test": _d0');
    expect(definitionsJs).not.toContain('prj_oidc_test:');
    expect(definitionsJs).toContain(hashSdkKey('vf_server_test_key_123'));
    expect(debug).toHaveBeenCalledWith(
      expect.stringContaining('prj_oidc_test has no environment'),
    );
  });

  describe('snapshotsDir', () => {
    let snapshotsDir: string;

    beforeEach(async () => {
      snapshotsDir = join(
        await mkdtemp(join(tmpdir(), 'flags-snapshots-')),
        'vercel-flags',
      );
    });

    afterEach(async () => {
      await rm(join(snapshotsDir, '..'), { recursive: true, force: true });
    });

    it('writes each datafile keyed by project ID and SDK key hash', async () => {
      const mockFetch = mockFetchWithSources(
        okJson({ environment: 'production', flag_a: { value: true } }),
      );

      const result = await prepareFlagsDefinitions({
        cwd: '/tmp/test-snapshots',
        env: {
          VERCEL_OIDC_TOKEN: createOidcToken('prj_oidc_test'),
          FLAGS: 'vf_server_test_key_123',
        },
        fetch: mockFetch,
        snapshotsDir,
      });

      expect(result).toEqual({ created: true, entryCount: 2 });

      const expected = { environment: 'production', flag_a: { value: true } };
      // file names keep the bare project id, the module key has the environment
      await expect(readdir(snapshotsDir)).resolves.toEqual(
        expect.arrayContaining(['prj_oidc_test.json']),
      );
      await expect(
        readFile(join(snapshotsDir, 'prj_oidc_test.json'), 'utf8').then(
          JSON.parse,
        ),
      ).resolves.toEqual(expected);
      await expect(
        readFile(
          join(snapshotsDir, `${hashSdkKey('vf_server_test_key_123')}.json`),
          'utf8',
        ).then(JSON.parse),
      ).resolves.toEqual(expected);
    });

    it('writes the same snapshot and module when only the fetch time changes', async () => {
      const cwd = await mkdtemp(join(tmpdir(), 'flags-snapshots-cwd-'));
      const snapshotPath = join(snapshotsDir, 'prj_oidc_test.json');
      const modulePath = join(
        cwd,
        'node_modules',
        '@vercel',
        'flags-definitions',
        'index.js',
      );
      const prepare = () =>
        prepareFlagsDefinitions({
          cwd,
          env: { VERCEL_OIDC_TOKEN: createOidcToken('prj_oidc_test') },
          fetch: mockFetchWithSources(
            okJson({ environment: 'production', flag_a: { value: true } }),
          ),
          snapshotsDir,
        });

      try {
        await prepare();
        const first = await readFile(snapshotPath, 'utf8');
        const firstModule = await readFile(modulePath, 'utf8');
        vi.setSystemTime(FETCH_TIME + 60_000);
        await prepare();

        await expect(readFile(snapshotPath, 'utf8')).resolves.toBe(first);
        await expect(readFile(modulePath, 'utf8')).resolves.toBe(firstModule);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it('replaces a symlink at a snapshot path instead of writing through it', async () => {
      const outside = join(snapshotsDir, '..', 'outside.txt');
      await writeFile(outside, 'original');
      await mkdir(snapshotsDir, { recursive: true });
      await symlink(outside, join(snapshotsDir, 'prj_oidc_test.json'));

      await prepareFlagsDefinitions({
        cwd: '/tmp/test-snapshots-symlink',
        env: { VERCEL_OIDC_TOKEN: createOidcToken('prj_oidc_test') },
        fetch: mockFetchWithSources(
          okJson({ environment: 'production', flag_a: { value: true } }),
        ),
        snapshotsDir,
      });

      await expect(readFile(outside, 'utf8')).resolves.toBe('original');
      const snapshotPath = join(snapshotsDir, 'prj_oidc_test.json');
      expect((await lstat(snapshotPath)).isSymbolicLink()).toBe(false);
      await expect(
        readFile(snapshotPath, 'utf8').then(JSON.parse),
      ).resolves.toEqual({
        environment: 'production',
        flag_a: { value: true },
      });
      await expect(readdir(snapshotsDir)).resolves.toEqual([
        'prj_oidc_test.json',
      ]);
    });

    it('keeps snapshots readable only by the owner', async () => {
      await mkdir(snapshotsDir, { recursive: true });
      const existingPath = join(snapshotsDir, 'prj_oidc_test.json');
      await writeFile(existingPath, '{}', { mode: 0o600 });

      await prepareFlagsDefinitions({
        cwd: '/tmp/test-snapshots-mode',
        env: {
          VERCEL_OIDC_TOKEN: createOidcToken('prj_oidc_test'),
          FLAGS: 'vf_server_test_key_123',
        },
        fetch: mockFetchWithSources(
          okJson({ environment: 'production', flag_a: { value: true } }),
        ),
        snapshotsDir,
      });

      const newPath = join(
        snapshotsDir,
        `${hashSdkKey('vf_server_test_key_123')}.json`,
      );
      expect((await stat(existingPath)).mode & 0o777).toBe(0o600);
      expect((await stat(newPath)).mode & 0o777).toBe(0o600);
    });

    it('does not write through a snapshotsDir that is a symlink', async () => {
      const outsideDir = join(snapshotsDir, '..', 'outside');
      await mkdir(outsideDir);
      await symlink(outsideDir, snapshotsDir);

      await prepareFlagsDefinitions({
        cwd: '/tmp/test-snapshots-symlink-dir',
        env: { VERCEL_OIDC_TOKEN: createOidcToken('prj_oidc_test') },
        fetch: mockFetchWithSources(
          okJson({ environment: 'production', flag_a: { value: true } }),
        ),
        snapshotsDir,
      });

      await expect(readdir(outsideDir)).resolves.toEqual([]);
    });

    it('does not create the directory when there are no flags entries', async () => {
      const result = await prepareFlagsDefinitions({
        cwd: '/tmp/test-snapshots-empty',
        env: {},
        fetch: vi.fn(),
        snapshotsDir,
      });

      expect(result).toEqual({ created: false, reason: 'no-flags-entries' });
      await expect(readdir(snapshotsDir)).rejects.toMatchObject({
        code: 'ENOENT',
      });
    });

    it('does not write snapshots when the option is not set', async () => {
      const mockFetch = mockFetchWithSources(
        okJson({ environment: 'production', flag_a: { value: true } }),
      );

      await prepareFlagsDefinitions({
        cwd: '/tmp/test-snapshots-unset',
        env: { FLAGS: 'vf_server_test_key_123' },
        fetch: mockFetch,
      });

      await expect(readdir(snapshotsDir)).rejects.toMatchObject({
        code: 'ENOENT',
      });
    });
  });

  it('retries transient failures and succeeds', async () => {
    const mockFetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ ok: false, status: 503, statusText: 'busy' })
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            environment: 'production',
            flag_a: { value: true },
          }),
      });

    const result = await prepareFlagsDefinitions({
      cwd: '/tmp/test-retry-success',
      env: { FLAGS_SECRET: 'vf_server_retry_key' },
      fetch: mockFetch,
    });

    expect(result).toEqual({ created: true, entryCount: 1 });
    expect(datafileCalls(mockFetch)).toHaveLength(3);
  });

  it('gives up after exhausting retries on persistent failures', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 500, statusText: 'boom' });

    await expect(
      prepareFlagsDefinitions({
        cwd: '/tmp/test-retry-exhausted',
        env: { FLAGS_SECRET: 'vf_server_retry_key' },
        fetch: mockFetch,
      }),
    ).rejects.toThrow(/500 boom/);

    // 1 initial attempt + FETCH_MAX_RETRIES retries
    expect(datafileCalls(mockFetch)).toHaveLength(4);
  });

  it('does not retry non-retryable client errors', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'unauthorized',
    });

    await expect(
      prepareFlagsDefinitions({
        cwd: '/tmp/test-no-retry',
        env: { FLAGS_SECRET: 'vf_server_retry_key' },
        fetch: mockFetch,
      }),
    ).rejects.toThrow(/401 unauthorized/);

    expect(datafileCalls(mockFetch)).toHaveLength(1);
  });

  it('stores OIDC definitions alongside SDK Keys with different datafiles', async () => {
    const mockFetch = mockFetchWithSources((_url, init) => {
      const isSdkKey =
        (init?.headers as Record<string, string> | undefined)?.authorization ===
        'Bearer vf_server_test_key_123';
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve(
            isSdkKey
              ? { environment: 'production', flag_a: { value: true } }
              : { environment: 'development', flag_b: { value: true } },
          ),
      });
    });

    const cwd = '/tmp/test-oidc-sdk-key-mix';
    const result = await prepareFlagsDefinitions({
      cwd,
      env: {
        VERCEL_OIDC_TOKEN: createOidcToken('prj_oidc_test'),
        FLAGS: 'vf_server_test_key_123',
      },
      fetch: mockFetch,
    });

    expect(result).toEqual({ created: true, entryCount: 2 });
    expect(datafileCalls(mockFetch)).toHaveLength(2);

    const definitionsJs = await readFile(
      `${cwd}/node_modules/@vercel/flags-definitions/index.js`,
      'utf8',
    );
    expect(definitionsJs).toMatchInlineSnapshot(`
      "const memo = (fn) => { let cached; return () => (cached ??= fn()); };

      const _d0 = memo(() => JSON.parse("{\\"environment\\":\\"production\\",\\"flag_a\\":{\\"value\\":true}}"));
      const _d1 = memo(() => JSON.parse("{\\"environment\\":\\"development\\",\\"flag_b\\":{\\"value\\":true}}"));

      const map = {
        "faab116281fa4201059a73f3ca8b7cad7fce9e1132988008784883fa2c78d64a": _d0,
        "prj_oidc_test": _d1,
        "prj_oidc_test:development": _d1,
      };

      export function get(key) {
        return map[key]?.() ?? null;
      }

      export const version = "1.0.1";"
    `);
  });
});

describe('snapshot tags', () => {
  // Shared with the producer; body strings are exact server responses.
  const fixture = {
    ...(JSON.parse(
      readFileSync(
        new URL(
          '../../vercel-flags-core/src/controller/__fixtures__/snapshot-tags.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as Record<'rev8' | 'rev8Twin', { tag: string; body: string }>),
    rev7Tag: 'v2:ct-ADFTOwKV0qS0qNjhP5Q',
  };

  function tagged(body: string, tag: string | null) {
    return vi.fn().mockImplementation(
      async () =>
        new Response(body, {
          status: 200,
          headers: tag === null ? {} : { 'x-vercel-flags-snapshot-tag': tag },
        }),
    );
  }

  async function prepareWith(
    cwd: string,
    env: Record<string, string>,
    fetchFn: typeof fetch,
    snapshotsDir?: string,
  ) {
    await prepareFlagsDefinitions({ cwd, env, fetch: fetchFn, snapshotsDir });
    const url = pathToFileURL(
      join(cwd, 'node_modules/@vercel/flags-definitions/index.js'),
    ).href;
    return import(/* @vite-ignore */ `${url}?${Math.random()}`);
  }

  it('copies the response header tag next to the unchanged body', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'flags-tag-'));
    try {
      const bundle = await prepareWith(
        cwd,
        { FLAGS: 'vf_server_tag' },
        tagged(fixture.rev8.body, fixture.rev8.tag),
      );
      expect(bundle.get(hashSdkKey('vf_server_tag'))).toEqual({
        ...JSON.parse(fixture.rev8.body),
        snapshotTag: fixture.rev8.tag,
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('keeps the tag under both OIDC keys and in the snapshot file', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'flags-tag-oidc-'));
    const snapshotsDir = join(cwd, 'snapshots');
    try {
      const bundle = await prepareWith(
        cwd,
        { VERCEL_OIDC_TOKEN: createOidcToken('prj_fixture') },
        mockFetchWithSources(
          () =>
            Promise.resolve(
              new Response(fixture.rev8.body, {
                headers: { 'x-vercel-flags-snapshot-tag': fixture.rev8.tag },
              }),
            ),
          [],
        ) as unknown as typeof fetch,
        snapshotsDir,
      );
      expect(bundle.get('prj_fixture').snapshotTag).toBe(fixture.rev8.tag);
      expect(bundle.get('prj_fixture:production').snapshotTag).toBe(
        fixture.rev8.tag,
      );
      const snapshot = JSON.parse(
        await readFile(join(snapshotsDir, 'prj_fixture.json'), 'utf8'),
      );
      expect(snapshot.snapshotTag).toBe(fixture.rev8.tag);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('writes identical output for identical responses and different output for a twin', async () => {
    const outputs: string[] = [];
    for (const entry of [fixture.rev8, fixture.rev8, fixture.rev8Twin]) {
      const cwd = await mkdtemp(join(tmpdir(), 'flags-tag-det-'));
      try {
        await prepareWith(
          cwd,
          { FLAGS: 'vf_server_tag' },
          tagged(entry.body, entry.tag),
        );
        outputs.push(
          await readFile(
            join(cwd, 'node_modules/@vercel/flags-definitions/index.js'),
            'utf8',
          ),
        );
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    }
    expect(outputs[0]).toBe(outputs[1]);
    expect(outputs[0]).not.toBe(outputs[2]);
  });

  it.each([
    ['absent', null],
    ['an older version', 'v1:4A4Zw3Q380YOhNM2kRp4IA'],
    ['not a tag', 'nope'],
  ])('omits the tag when the header is %s (legacy), even with a stale body tag', async (_name, header) => {
    const cwd = await mkdtemp(join(tmpdir(), 'flags-tag-bad-'));
    try {
      const body = JSON.stringify({
        ...JSON.parse(fixture.rev8.body),
        snapshotTag: fixture.rev7Tag,
      });
      const bundle = await prepareWith(
        cwd,
        { FLAGS: 'vf_server_tag' },
        tagged(body, header),
      );
      expect(bundle.get(hashSdkKey('vf_server_tag'))).toEqual(
        JSON.parse(fixture.rev8.body),
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it.each([
    ['a tag of other content', 'v2:AAAAAAAAAAAAAAAAAAAAAA'],
    ['a malformed v2 tag', 'v2:short'],
    ['a padded v2 tag', 'v2:4A4Zw3Q380YOhNM2kRp4I='],
  ])('never bundles a snapshot with %s, nor strips its tag to bundle it', async (_name, header) => {
    const cwd = await mkdtemp(join(tmpdir(), 'flags-tag-corrupt-'));
    try {
      const fetchFn = tagged(fixture.rev8.body, header);
      await expect(
        prepareFlagsDefinitions({
          cwd,
          env: { FLAGS: 'vf_server_tag' },
          fetch: fetchFn,
        }),
      ).rejects.toThrow(/corrupt/);
      expect(fetchFn).toHaveBeenCalledTimes(4);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe('snapshot tag computation', () => {
  const vectors = JSON.parse(
    readFileSync(
      new URL(
        '../../vercel-flags-core/src/controller/__fixtures__/snapshot-tags.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );

  it('tags the shared edge vectors, whatever the key order or number spelling', () => {
    expect(computeSnapshotTag(JSON.parse(vectors.edge.body))).toBe(
      vectors.edge.tag,
    );
    expect(computeSnapshotTag(JSON.parse(vectors.edgeShuffled.body))).toBe(
      vectors.edge.tag,
    );
    expect(computeSnapshotTag(JSON.parse(vectors.edgeNestedChanged.body))).toBe(
      vectors.edgeNestedChanged.tag,
    );
    expect(vectors.edgeNestedChanged.tag).not.toBe(vectors.edge.tag);
    expect(vectors.edge.canonical).toContain('\u2028');
  });

  it.each([
    [null],
    [[1]],
    ['x'],
    [1],
    [undefined],
  ])('rejects unsupported content %j', (content) => {
    expect(() => computeSnapshotTag(content)).toThrow(TypeError);
    expect(verifySnapshotCandidate(content, vectors.edge.tag)).toBe(false);
  });

  it('ignores a matching tag carried by the candidate itself', () => {
    expect(
      verifySnapshotCandidate(
        { ...JSON.parse(vectors.edge.body), definitions: {} },
        vectors.edge.tag,
      ),
    ).toBe(false);
    expect(
      verifySnapshotCandidate(JSON.parse(vectors.edge.body), vectors.edge.tag),
    ).toBe(true);
  });
});
