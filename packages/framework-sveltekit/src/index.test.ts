import type { RequestEvent } from '@sveltejs/kit';
import {
  createAccessProof,
  decryptFlagValues,
  encryptOverrides,
  flag,
  precompute,
  serialize,
} from 'flags';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as svelteKit from '$app/server';
import { codeSource } from '../test/code-source';
import { createHandle } from '.';

vi.mock('$app/server', () => ({ getRequestEvent: vi.fn() }));

const secret = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';
const getRequestEvent = vi.mocked(svelteKit.getRequestEvent);

const summerSale = flag<boolean>({
  source: codeSource,
  key: 'summer-sale',
  description: 'The summer sale',
  options: [false, true],
  decide: () => true,
});

/** Runs the handle hook for a request, with a page that evaluates flags */
async function render(
  url: string,
  page: () => Promise<void>,
  init: HeadersInit = {},
) {
  const request = new Request(url, { headers: init });
  const event = { request, url: new URL(url), params: {} } as RequestEvent;
  getRequestEvent.mockReturnValue({ request, url: event.url } as never);
  const handle = createHandle({ secret, flags: { summerSale } });
  return handle({
    event,
    resolve: async (_event, options) => {
      await page();
      const html = '<html><body><p>page</p></body></html>';
      const transformed =
        (await options?.transformPageChunk?.({ html, done: true })) ?? html;
      return new Response(transformed);
    },
  });
}

beforeEach(() => {
  vi.stubEnv('FLAGS_SECRET', '');
});

afterEach(() => {
  getRequestEvent.mockReset();
  vi.unstubAllEnvs();
});

describe('createHandle', () => {
  it('uses the hook secret for precomputation unless the caller supplies one', async () => {
    const other = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    vi.stubEnv('FLAGS_SECRET', other);
    const group = [summerSale] as const;
    const hookCode = await serialize(group, [true], secret);
    const otherCode = await serialize(group, [false]);

    await render('https://shop.example/', async () => {
      await expect(summerSale(hookCode, group)).resolves.toBe(true);
      await expect(summerSale(otherCode, group)).rejects.toThrow();
      await expect(summerSale(otherCode, group, other)).resolves.toBe(false);
      const code = await precompute(group);
      await expect(summerSale(code, group, secret)).resolves.toBe(true);
    });
  });

  it('puts the values of the flags of the page into the HTML', async () => {
    const response = await render('https://shop.example/', async () => {
      await summerSale();
    });
    const html = await response.text();

    const match =
      /<script type="application\/json" data-flag-values>(.*?)<\/script><\/body>/.exec(
        html,
      );
    expect(match).not.toBeNull();
    const encrypted = JSON.parse(match?.[1] ?? '""') as string;
    await expect(decryptFlagValues(encrypted, secret)).resolves.toEqual({
      'summer-sale': true,
    });
  });

  it('leaves the HTML as it is when the page evaluated no flag', async () => {
    const response = await render('https://shop.example/', async () => {});

    expect(await response.text()).toBe('<html><body><p>page</p></body></html>');
  });

  it('serves /.well-known/vercel/flags for a valid proof', async () => {
    const proof = await createAccessProof(secret);
    const response = await render(
      'https://shop.example/.well-known/vercel/flags',
      async () => {},
      { Authorization: `Bearer ${proof}` },
    );

    expect(response.status).toBe(200);
    const data = (await response.json()) as {
      definitions: Record<string, { description?: string }>;
    };
    expect(data.definitions['summer-sale']?.description).toBe(
      'The summer sale',
    );
  });

  it('responds with 401 to /.well-known/vercel/flags without a proof', async () => {
    const response = await render(
      'https://shop.example/.well-known/vercel/flags',
      async () => {},
    );

    expect(response.status).toBe(401);
  });

  it('gives the flags the request of the hook, without getRequestEvent', async () => {
    const host = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'host',
      decide: ({ headers }) => headers.get('host') ?? 'none',
    });
    let value: string | undefined;

    await render(
      'https://shop.example/',
      async () => {
        getRequestEvent.mockImplementation(() => {
          throw new Error('getRequestEvent must not be called');
        });
        // Also in work which the page starts later
        value = await new Promise((resolve) =>
          setTimeout(() => resolve(host()), 0),
        );
      },
      { host: 'shop.example' },
    );

    expect(value).toBe('shop.example');
  });

  it('uses no value which an earlier handler accepted with FLAGS_SECRET', async () => {
    const environmentSecret = 'A'.repeat(43);
    vi.stubEnv('FLAGS_SECRET', environmentSecret);
    const sale = flag<boolean>({
      source: codeSource,
      key: 'early-sale',
      decide: () => false,
    });
    const cookie = await encryptOverrides(
      { 'early-sale': true },
      environmentSecret,
    );
    const url = 'https://shop.example/';
    const request = new Request(url, {
      headers: { cookie: `flag-overrides=${cookie}` },
    });
    const event = { request, url: new URL(url), params: {} } as RequestEvent;
    getRequestEvent.mockReturnValue({ request, url: event.url } as never);

    // E.g. a handle hook before createHandle, with getRequestEvent()
    await expect(sale()).resolves.toBe(true);

    let inHook: boolean | undefined;
    await createHandle({ secret, flags: { summerSale } })({
      event,
      resolve: async () => {
        inHook = await sale();
        return new Response('page');
      },
    });

    // The same flag with the same entities, with the secret of the hook
    expect(inHook).toBe(false);
  });

  it('checks the override cookie with its secret, not with another FLAGS_SECRET', async () => {
    // FLAGS_SECRET of the environment is another key than the one of the hook
    const environmentSecret = 'A'.repeat(43);
    vi.stubEnv('FLAGS_SECRET', environmentSecret);
    const sale = flag<boolean>({
      source: codeSource,
      key: 'sale',
      decide: () => false,
    });
    const valueWith = async (key: string) => {
      const cookie = await encryptOverrides({ sale: true }, key);
      let value: boolean | undefined;
      await render(
        'https://shop.example/',
        async () => {
          value = await sale();
        },
        { cookie: `flag-overrides=${cookie}` },
      );
      return value;
    };

    // A cookie for the key of the environment is not accepted
    await expect(valueWith(environmentSecret)).resolves.toBe(false);
    // A cookie for the secret of the hook is
    await expect(valueWith(secret)).resolves.toBe(true);
  });

  it('takes no override for a flag whose key is a property of Object.prototype', async () => {
    const constructorFlag = flag<boolean>({
      key: 'constructor',
      source: codeSource,
      decide: () => false,
    });
    const toStringFlag = flag<boolean>({
      key: 'toString',
      source: codeSource,
      decide: () => false,
    });
    // A valid cookie of the hook, for another flag
    const cookie = await encryptOverrides({ 'summer-sale': false }, secret);
    let values: boolean[] = [];
    await render(
      'https://shop.example/',
      async () => {
        values = [await constructorFlag(), await toStringFlag()];
      },
      { cookie: `flag-overrides=${cookie}` },
    );

    expect(values).toEqual([false, false]);
  });
});
