import crypto from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptOverrides } from '..';
import { resetFlagOverridesKeys } from '../lib/flag-overrides-platform';
import { createHandle, flag, getProviderData } from '.';

vi.mock('$env/dynamic/private', () => ({ FLAGS_SECRET: 'secret' }));

describe('getProviderData', () => {
  it('is a function', () => {
    expect(typeof getProviderData).toBe('function');
  });
});

describe('flag', () => {
  it('defines a key', async () => {
    const f = flag<boolean>({ key: 'first-flag', decide: () => false });
    expect(f).toHaveProperty('key', 'first-flag');
  });
});

describe('overrides', () => {
  const secret = crypto.randomBytes(32).toString('base64url');

  async function evaluateWithCookie(cookie: string) {
    const decide = vi.fn(() => 'decided');
    const f = flag<string>({ key: 'first-flag', decide });
    const handle = createHandle({ secret });
    let value: string | undefined;
    await handle({
      event: {
        request: new Request('https://example.com', { headers: { cookie } }),
        params: {},
      } as any,
      resolve: (async () => {
        value = await f();
        return new Response('ok');
      }) as any,
    });
    return { value, decide };
  }

  it('reads the vercel-flag-overrides cookie', async () => {
    const token = await encryptOverrides({ 'first-flag': 'old' }, secret);
    const { value, decide } = await evaluateWithCookie(
      `vercel-flag-overrides=${token}`,
    );
    expect(value).toBe('old');
    expect(decide).not.toHaveBeenCalled();
  });

  describe('experimental_reportOverride', () => {
    const entities = { user: { id: 'user_1' } };

    async function evaluateOverridden(
      flags: (() => boolean | Promise<boolean>)[],
    ) {
      const token = await encryptOverrides({ 'first-flag': true }, secret);
      const handle = createHandle({ secret });
      let values: boolean[] = [];
      await handle({
        event: {
          request: new Request('https://example.com', {
            headers: { cookie: `vercel-flag-overrides=${token}` },
          }),
          params: {},
        } as any,
        resolve: (async () => {
          values = await Promise.all(flags.map((f) => f()));
          return new Response('ok');
        }) as any,
      });
      return values;
    }

    it('reports the override to the adapter after it initializes', async () => {
      const decide = vi.fn(() => false);
      const calls: string[] = [];
      const initialize = vi.fn(async () => {
        calls.push('initialize');
      });
      const reportOverride = vi.fn(async () => {
        calls.push('reportOverride');
      });
      const f = flag<boolean, typeof entities>({
        key: 'first-flag',
        identify: () => entities,
        adapter: {
          decide,
          initialize,
          experimental_reportOverride: reportOverride,
        },
      });

      await expect(evaluateOverridden([f])).resolves.toEqual([true]);
      expect(decide).not.toHaveBeenCalled();
      expect(initialize).toHaveBeenCalledOnce();
      expect(reportOverride).toHaveBeenCalledWith({
        key: 'first-flag',
        value: true,
        entities,
      });
      expect(calls).toEqual(['initialize', 'reportOverride']);
    });

    it('shares identify with flags which are not overridden', async () => {
      const identify = vi.fn(() => entities);
      const reportOverride = vi.fn();
      const decide = vi.fn(() => false);
      const overridden = flag<boolean, typeof entities>({
        key: 'first-flag',
        identify,
        adapter: { decide, experimental_reportOverride: reportOverride },
      });
      const decided = flag<boolean, typeof entities>({
        key: 'second-flag',
        identify,
        decide,
      });

      await expect(evaluateOverridden([overridden, decided])).resolves.toEqual([
        true,
        false,
      ]);
      expect(identify).toHaveBeenCalledOnce();
      expect(reportOverride).toHaveBeenCalledOnce();
      expect(decide).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ entities }),
      );
    });

    it('does not initialize or identify when the adapter has no hook', async () => {
      const decide = vi.fn(() => false);
      const initialize = vi.fn(async () => {});
      const identify = vi.fn(() => entities);
      const f = flag<boolean, typeof entities>({
        key: 'first-flag',
        identify,
        adapter: { decide, initialize },
      });

      await expect(evaluateOverridden([f])).resolves.toEqual([true]);
      expect(decide).not.toHaveBeenCalled();
      expect(initialize).not.toHaveBeenCalled();
      expect(identify).not.toHaveBeenCalled();
    });

    it('returns the override when the hook throws', async () => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const error = new Error('report failed');
      const f = flag<boolean>({
        key: 'first-flag',
        adapter: {
          decide: () => false,
          experimental_reportOverride: () => {
            throw error;
          },
        },
      });

      await expect(evaluateOverridden([f])).resolves.toEqual([true]);
      expect(consoleError).toHaveBeenCalledWith(
        'flags: Failed to report flag override',
        error,
      );
      consoleError.mockRestore();
    });
  });

  describe('with a token which Vercel signs', () => {
    afterEach(() => {
      resetFlagOverridesKeys();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    });

    async function signedToken() {
      const { privateKey, publicKey } = await generateKeyPair('ES256');
      const jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'ES256' };
      const fetch = vi.fn(
        async () => new Response(JSON.stringify({ keys: [jwk] })),
      );
      vi.stubGlobal('fetch', fetch);
      resetFlagOverridesKeys();
      const token = await new SignJWT({
        ver: 1,
        pur: 'flag-overrides',
        scope: { projectIds: ['prj_1'], environments: ['preview'] },
        overrides: { 'first-flag': 'signed' },
      })
        .setProtectedHeader({ alg: 'ES256', kid: 'k' })
        .setIssuer(
          'https://kms.vercel.com/64af96a2-ba60-42ef-91af-459fcef6f864',
        )
        .setAudience('vercel:flag-overrides')
        .setIssuedAt()
        .setExpirationTime('2m')
        .sign(privateKey);
      return { token, fetch };
    }

    it('accepts the token on Vercel, even with a secret', async () => {
      vi.stubEnv('VERCEL', '1');
      vi.stubEnv('VERCEL_PROJECT_ID', 'prj_1');
      vi.stubEnv('VERCEL_TARGET_ENV', 'preview');
      vi.stubEnv('VERCEL_OIDC_TOKEN', '');
      const { token, fetch } = await signedToken();

      const { value, decide } = await evaluateWithCookie(
        `vercel-flag-overrides=${token}`,
      );
      expect(value).toBe('signed');
      expect(decide).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledOnce();
    });

    it('ignores the token outside of Vercel', async () => {
      vi.stubEnv('VERCEL', '');
      vi.stubEnv('VERCEL_OIDC_TOKEN', '');
      const { token, fetch } = await signedToken();

      const { value, decide } = await evaluateWithCookie(
        `vercel-flag-overrides=${token}`,
      );
      expect(value).toBe('decided');
      expect(decide).toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    });
  });
});
