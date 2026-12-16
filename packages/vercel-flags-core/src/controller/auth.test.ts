import { getVercelOidcToken } from '@vercel/oidc';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Authentication,
  getEnvironmentFromOidcToken,
  OidcTokenError,
} from './auth';

vi.mock('@vercel/oidc', () => ({ getVercelOidcToken: vi.fn() }));

describe('Authentication.resolveToken', () => {
  it.each([
    "The 'x-vercel-oidc-token' header is missing from the request.\nUnable to find project root directory. Have you linked your project with `vc link?`",
    "The 'x-vercel-oidc-token' header is missing from the request.\nproject.json not found, have you linked your project with `vc link?`",
    'Expected a string-valued projectId property. Try running `vc link` to re-link your project.',
    "The 'x-vercel-oidc-token' header is missing from the request.\nNo authentication found. Please log in with the Vercel CLI (vercel login).",
    "The 'x-vercel-oidc-token' header is missing from the request.",
  ])('fails with OidcTokenError without credentials: %s', async (message) => {
    const cause = new Error(message);
    vi.mocked(getVercelOidcToken).mockRejectedValueOnce(cause);
    await expect(
      new Authentication(undefined).resolveToken(),
    ).rejects.toMatchObject({ name: 'OidcTokenError', cause });
  });

  it.each([
    "The 'x-vercel-oidc-token' header is missing from the request.\nFailed to refresh OIDC token: Internal Server Error",
    "The 'x-vercel-oidc-token' header is missing from the request.\nFailed to refresh authentication token.",
    'fetch failed',
  ])('keeps a failed token refresh retryable: %s', async (message) => {
    const cause = new Error(message);
    vi.mocked(getVercelOidcToken).mockRejectedValueOnce(cause);
    const error = await new Authentication(undefined)
      .resolveToken()
      .catch((error: unknown) => error);
    expect(error).not.toBeInstanceOf(OidcTokenError);
    expect(error).toMatchObject({
      message: expect.stringContaining(
        '@vercel/flags-core: Failed to get OIDC token.',
      ),
      cause,
    });
  });
});

function oidcToken(claims: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none' })}.${encode(claims)}.signature`;
}

describe('getEnvironmentFromOidcToken', () => {
  it.each([
    ['production', 'production'],
    ['preview', 'preview'],
    ['development', 'development'],
    ['staging', 'preview'],
    ['Production', 'preview'],
  ])('maps the claim %s to %s', (claim, expected) => {
    expect(
      getEnvironmentFromOidcToken(
        oidcToken({ project_id: 'prj_1', environment: claim }),
      ),
    ).toBe(expected);
  });

  it.each([undefined, '', 1, null])('throws for the claim %s', (claim) => {
    expect(() =>
      getEnvironmentFromOidcToken(
        oidcToken({ project_id: 'prj_1', environment: claim }),
      ),
    ).toThrow('Missing environment claim in OIDC token');
  });
});

describe('Authentication bundled definitions lookup', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('static', () => {
    it.each([
      'production',
      'preview',
      'development',
    ])('uses VERCEL_ENV=%s with VERCEL_PROJECT_ID', (environment) => {
      vi.stubEnv('VERCEL_PROJECT_ID', 'prj_env');
      vi.stubEnv('VERCEL_ENV', environment);
      expect(
        new Authentication(undefined).getStaticBundledDefinitionsLookup(),
      ).toEqual({ type: 'project-id', projectId: 'prj_env', environment });
    });

    it.each(['', 'staging', 'test'])('is unknown for VERCEL_ENV=%j', (env) => {
      vi.stubEnv('VERCEL_PROJECT_ID', 'prj_env');
      vi.stubEnv('VERCEL_ENV', env);
      expect(
        new Authentication(undefined).getStaticBundledDefinitionsLookup(),
      ).toBeUndefined();
    });

    it('is unknown without VERCEL_ENV for a source project', () => {
      vi.stubEnv('VERCEL_ENV', '');
      expect(
        new Authentication(undefined, {
          projectId: 'prj_source',
        }).getStaticBundledDefinitionsLookup(),
      ).toBeUndefined();
    });

    it('uses the source project with VERCEL_ENV', () => {
      vi.stubEnv('VERCEL_PROJECT_ID', 'prj_env');
      vi.stubEnv('VERCEL_ENV', 'development');
      expect(
        new Authentication(undefined, {
          projectId: 'prj_source',
        }).getStaticBundledDefinitionsLookup(),
      ).toEqual({
        type: 'project-id',
        projectId: 'prj_source',
        environment: 'development',
      });
    });

    it('keeps the sdk key lookup without VERCEL_ENV', () => {
      vi.stubEnv('VERCEL_ENV', '');
      expect(
        new Authentication('vf_server_abc').getStaticBundledDefinitionsLookup(),
      ).toEqual({ type: 'sdk-key', sdkKey: 'vf_server_abc' });
    });
  });

  describe('resolved', () => {
    it('takes project and environment from the token, not from VERCEL_ENV', async () => {
      vi.stubEnv('VERCEL_ENV', 'production');
      vi.stubEnv('VERCEL_PROJECT_ID', 'prj_env');
      vi.mocked(getVercelOidcToken).mockResolvedValueOnce(
        oidcToken({ project_id: 'prj_token', environment: 'development' }),
      );
      await expect(
        new Authentication(undefined).resolveBundledDefinitionsLookup(),
      ).resolves.toEqual({
        type: 'project-id',
        projectId: 'prj_token',
        environment: 'development',
      });
    });

    it('normalizes a custom environment to preview', async () => {
      vi.mocked(getVercelOidcToken).mockResolvedValueOnce(
        oidcToken({ project_id: 'prj_token', environment: 'staging' }),
      );
      await expect(
        new Authentication(undefined).resolveBundledDefinitionsLookup(),
      ).resolves.toMatchObject({ environment: 'preview' });
    });

    it('uses the source project with the environment of the token', async () => {
      vi.mocked(getVercelOidcToken).mockResolvedValueOnce(
        oidcToken({ project_id: 'prj_token', environment: 'production' }),
      );
      await expect(
        new Authentication(undefined, {
          projectId: 'prj_source',
        }).resolveBundledDefinitionsLookup(),
      ).resolves.toEqual({
        type: 'project-id',
        projectId: 'prj_source',
        environment: 'production',
      });
    });

    it('throws when the environment claim is missing', async () => {
      vi.mocked(getVercelOidcToken).mockResolvedValueOnce(
        oidcToken({ project_id: 'prj_token' }),
      );
      await expect(
        new Authentication(undefined).resolveBundledDefinitionsLookup(),
      ).rejects.toThrow('Missing environment claim');
    });

    it('returns the sdk key lookup without resolving a token', async () => {
      await expect(
        new Authentication('vf_server_abc').resolveBundledDefinitionsLookup(),
      ).resolves.toEqual({ type: 'sdk-key', sdkKey: 'vf_server_abc' });
    });
  });
});
