import { afterEach, describe, expect, it } from 'vitest';
import { evaluate } from './evaluate';
import { flag } from './flag';
import { type FrameworkBinding, setFramework } from './lib/framework';

afterEach(() => {
  setFramework(undefined);
});

/**
 * A binding which records the order of its calls, as Next.js does it: the
 * request first, then io(), which suspends a runtime prerender.
 */
function recordingBinding(order: string[]): FrameworkBinding {
  const headers = new Headers({ cookie: 'user=u1' });
  return {
    name: 'test',
    async getHeaders() {
      return headers as never;
    },
    async getRequest() {
      order.push('getRequest');
      return { headers: headers as never };
    },
    isFrameworkSignal: () => false,
    async beforeSyncIO() {
      order.push('beforeSyncIO');
    },
  };
}

describe('beforeSyncIO of the framework', () => {
  it('runs after the request is read and before the code of the flag', async () => {
    const order: string[] = [];
    setFramework(recordingBinding(order));
    const random = flag<boolean>({
      key: 'random',
      identify: () => {
        order.push('identify');
        return { at: Date.now() };
      },
      decide: () => {
        order.push('decide');
        return Math.random() < 2;
      },
    });

    await expect(random()).resolves.toBe(true);

    expect(order).toEqual(['getRequest', 'beforeSyncIO', 'identify', 'decide']);
  });

  it('runs for evaluate() before its flags', async () => {
    const order: string[] = [];
    setFramework(recordingBinding(order));
    const a = flag<boolean>({
      key: 'a',
      decide: () => {
        order.push('decide a');
        return true;
      },
    });

    await expect(evaluate([a])).resolves.toEqual([true]);

    expect(order).toEqual(['getRequest', 'beforeSyncIO', 'decide a']);
  });
});
