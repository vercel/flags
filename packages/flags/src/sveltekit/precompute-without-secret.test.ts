import type { RequestEvent } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHandle, flag, generatePermutations, precompute } from '..';

vi.hoisted(() => {
  delete process.env.FLAGS_SECRET;
});

const flagA = flag<boolean>({ key: 'a', decide: () => true });
const group = [flagA];

beforeEach(() => {
  vi.stubEnv('VERCEL_PROJECT_KEY', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('SvelteKit precompute without FLAGS_SECRET', () => {
  it('signs and reads codes with the key of the deployment', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-a');

    const request = new Request('https://shop.example/');
    const code = await precompute(group, request);

    // the build creates the same code
    await expect(generatePermutations(group)).resolves.toContain(code);

    // a page of the same deployment reads it
    let value: boolean | undefined;
    await createHandle({ flags: { flagA } })({
      event: { request, params: {} } as unknown as RequestEvent,
      resolve: async () => {
        value = await flagA(code, group);
        return new Response();
      },
    });
    expect(value).toBe(true);
  });

  it('prefers FLAGS_PRECOMPUTE_SECRET over the key of the deployment, in precompute and in the handle', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-a');
    const request = new Request('https://shop.example/');
    const withDeploymentKey = await precompute(group, request);

    vi.stubEnv('FLAGS_PRECOMPUTE_SECRET', 'b'.repeat(43));
    const code = await precompute(group, request);
    expect(code).not.toBe(withDeploymentKey);
    await expect(generatePermutations(group)).resolves.toContain(code);

    let value: boolean | undefined;
    await createHandle({ flags: { flagA } })({
      event: { request, params: {} } as unknown as RequestEvent,
      resolve: async () => {
        value = await flagA(code, group);
        return new Response();
      },
    });
    expect(value).toBe(true);
  });

  it('signs with the project key, which is the same in every deployment', async () => {
    vi.stubEnv('VERCEL_PROJECT_KEY', 'key-of-project-a');
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-a');
    const request = new Request('https://shop.example/');
    const code = await precompute(group, request);

    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', 'key-of-deployment-b');
    await expect(precompute(group, request)).resolves.toBe(code);
    await expect(generatePermutations(group)).resolves.toContain(code);

    vi.stubEnv('VERCEL_PROJECT_KEY', 'key-of-project-b');
    await expect(precompute(group, request)).resolves.not.toBe(code);
  });

  it('prefers FLAGS_PRECOMPUTE_SECRET over the project key', async () => {
    vi.stubEnv('VERCEL_PROJECT_KEY', 'key-of-project-a');
    const request = new Request('https://shop.example/');
    const withProjectKey = await precompute(group, request);

    vi.stubEnv('FLAGS_PRECOMPUTE_SECRET', 'b'.repeat(43));
    await expect(precompute(group, request)).resolves.not.toBe(withProjectKey);
  });

  it('throws outside of Vercel without the OIDC token of vercel env pull', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', '');
    vi.stubEnv('VERCEL_PROJECT_KEY', '');
    vi.stubEnv('VERCEL', '');
    vi.stubEnv('VERCEL_OIDC_TOKEN', '');

    await expect(generatePermutations(group)).rejects.toThrow(
      'vercel env pull',
    );
  });

  it('signs and reads codes with a public secret in local development', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', '');
    vi.stubEnv('VERCEL_PROJECT_KEY', '');
    vi.stubEnv('VERCEL', '');
    // The OIDC token of `vercel env pull`, which is only decoded
    vi.stubEnv(
      'VERCEL_OIDC_TOKEN',
      `e30.${Buffer.from(JSON.stringify({ environment: 'development' })).toString('base64url')}.signature`,
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const request = new Request('https://shop.example/');
    const code = await precompute(group, request);
    await expect(generatePermutations(group)).resolves.toContain(code);

    let value: boolean | undefined;
    await createHandle({ flags: { flagA } })({
      event: { request, params: {} } as unknown as RequestEvent,
      resolve: async () => {
        value = await flagA(code, group);
        return new Response();
      },
    });
    expect(value).toBe(true);
  });

  it('throws on Vercel when there is no key of the deployment either', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_KEY', '');
    vi.stubEnv('VERCEL_PROJECT_KEY', '');
    vi.stubEnv('VERCEL', '1');

    await expect(generatePermutations(group)).rejects.toThrow(
      'No secret provided',
    );
  });
});
