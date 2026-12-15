import { base64url } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  precomputeSecretOrThrow,
  vercelPrecomputeSecret,
} from './precompute-secret';

const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

/** A `VERCEL_OIDC_TOKEN` of `vercel env pull`, which is only decoded */
function oidcToken(environment: string): string {
  const claims = Buffer.from(JSON.stringify({ environment })).toString(
    'base64url',
  );
  return `e30.${claims}.signature`;
}

beforeEach(() => {
  vi.stubEnv('VERCEL', '');
  vi.stubEnv('VERCEL_DEPLOYMENT_KEY', '');
  vi.stubEnv('VERCEL_PROJECT_KEY', '');
  vi.stubEnv('FLAGS_SECRET', '');
  vi.stubEnv('FLAGS_PRECOMPUTE_SECRET', '');
  vi.stubEnv('VERCEL_OIDC_TOKEN', oidcToken('development'));
  warn.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  Reflect.deleteProperty(globalThis, REQUEST_CONTEXT);
});

describe('vercelPrecomputeSecret', () => {
  it('returns undefined without VERCEL_PROJECT_KEY and VERCEL_DEPLOYMENT_KEY', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', '');
    vi.stubEnv('VERCEL_PROJECT_KEY', '');
    await expect(vercelPrecomputeSecret()).resolves.toBeUndefined();
  });

  it('derives the same 32 bytes for the same deployment key', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-a');
    const secret = await vercelPrecomputeSecret();
    expect(base64url.decode(secret as string)).toHaveLength(32);
    await expect(vercelPrecomputeSecret()).resolves.toBe(secret);
  });

  it('does not return the deployment key itself', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-a');
    await expect(vercelPrecomputeSecret()).resolves.not.toBe(
      'key-of-deployment-a',
    );
  });

  it('derives a different secret for another deployment key', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-a');
    const a = await vercelPrecomputeSecret();
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-b');
    await expect(vercelPrecomputeSecret()).resolves.not.toBe(a);
  });

  it('derives the same secret from the project key in every deployment', async () => {
    vi.stubEnv('VERCEL_PROJECT_KEY', 'key-of-project-a');
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-a');
    const a = await vercelPrecomputeSecret();
    expect(base64url.decode(a as string)).toHaveLength(32);
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-b');
    await expect(vercelPrecomputeSecret()).resolves.toBe(a);
  });

  it('prefers the project key over the deployment key', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-a');
    const withDeploymentKey = await vercelPrecomputeSecret();
    vi.stubEnv('VERCEL_PROJECT_KEY', 'key-of-project-a');
    const withProjectKey = await vercelPrecomputeSecret();
    expect(withProjectKey).not.toBe(withDeploymentKey);
    expect(base64url.decode(withProjectKey as string)).toHaveLength(32);
  });

  it('derives from the project key without a deployment key', async () => {
    vi.stubEnv('VERCEL_PROJECT_KEY', 'key-of-project-a');
    const secret = await vercelPrecomputeSecret();
    expect(secret).toBeDefined();
    expect(secret).not.toBe('key-of-project-a');
  });

  it('derives a different secret for another project key', async () => {
    vi.stubEnv('VERCEL_PROJECT_KEY', 'key-of-project-a');
    const a = await vercelPrecomputeSecret();
    vi.stubEnv('VERCEL_PROJECT_KEY', 'key-of-project-b');
    await expect(vercelPrecomputeSecret()).resolves.not.toBe(a);
  });
});

describe('precomputeSecretOrThrow', () => {
  it('prefers the given secret', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-a');
    await expect(precomputeSecretOrThrow('given', 'missing')).resolves.toBe(
      'given',
    );
  });

  it('throws outside of Vercel without the OIDC token of vercel env pull', async () => {
    vi.stubEnv('VERCEL_OIDC_TOKEN', '');
    await expect(precomputeSecretOrThrow(undefined, 'missing')).rejects.toThrow(
      'vercel env pull',
    );
  });

  it('throws outside of Vercel with an OIDC token of another environment', async () => {
    vi.stubEnv('VERCEL_OIDC_TOKEN', oidcToken('production'));
    await expect(precomputeSecretOrThrow(undefined, 'missing')).rejects.toThrow(
      'FLAGS_PRECOMPUTE_SECRET',
    );
  });

  it('uses a public secret in local development of a Vercel project', async () => {
    const secret = await precomputeSecretOrThrow(undefined, 'missing');
    expect(base64url.decode(secret)).toHaveLength(32);
    await expect(precomputeSecretOrThrow(undefined, 'missing')).resolves.toBe(
      secret,
    );
  });

  it('warns one time when it uses the public secret in production', async () => {
    vi.resetModules();
    const fresh = await import('./precompute-secret');
    vi.stubEnv('NODE_ENV', 'production');
    await fresh.precomputeSecretOrThrow(undefined, 'missing');
    await fresh.precomputeSecretOrThrow(undefined, 'missing');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('FLAGS_SECRET'));
  });

  it('does not warn in development', async () => {
    vi.resetModules();
    const fresh = await import('./precompute-secret');
    vi.stubEnv('NODE_ENV', 'development');
    await fresh.precomputeSecretOrThrow(undefined, 'missing');
    expect(warn).not.toHaveBeenCalled();
  });

  it('prefers the key of the deployment over the public secret', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-a');
    await expect(precomputeSecretOrThrow(undefined, 'missing')).resolves.toBe(
      await vercelPrecomputeSecret(),
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('prefers the project key over the public secret', async () => {
    vi.stubEnv('VERCEL_PROJECT_KEY', 'key-of-project-a');
    await expect(precomputeSecretOrThrow(undefined, 'missing')).resolves.toBe(
      await vercelPrecomputeSecret(),
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('prefers a secret of the user over the project key', async () => {
    vi.stubEnv('VERCEL_PROJECT_KEY', 'key-of-project-a');
    await expect(precomputeSecretOrThrow('given', 'missing')).resolves.toBe(
      'given',
    );

    vi.stubEnv('FLAGS_PRECOMPUTE_SECRET', 'precompute');
    await expect(precomputeSecretOrThrow(undefined, 'missing')).resolves.toBe(
      'precompute',
    );

    vi.stubEnv('FLAGS_SECRET', 'flags');
    await expect(precomputeSecretOrThrow(undefined, 'missing')).resolves.toBe(
      'flags',
    );
  });

  it('throws on Vercel without any secret', async () => {
    vi.stubEnv('VERCEL', '1');
    await expect(precomputeSecretOrThrow(undefined, 'missing')).rejects.toThrow(
      'missing',
    );
  });

  it('throws in a deployment which does not expose the system environment variables', async () => {
    Reflect.set(globalThis, REQUEST_CONTEXT, { get: () => ({}) });
    await expect(precomputeSecretOrThrow(undefined, 'missing')).rejects.toThrow(
      'missing',
    );
  });
});
