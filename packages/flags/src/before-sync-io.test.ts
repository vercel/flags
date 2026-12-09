import { afterEach, describe, expect, it } from 'vitest';
import { codeSource, providerOf } from './__fixtures__/provider';
import { evaluate } from './evaluate';
import { flag } from './flag';
import { type FrameworkBinding, setFramework } from './lib/framework';
import { defineSource } from './source';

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
    const clock = defineSource({
      provider: providerOf({}),
      getEvaluationContext: () => {
        order.push('getEvaluationContext');
        return { at: Date.now() };
      },
    });
    const random = flag<boolean>({
      source: clock,
      key: 'random',
      decide: () => {
        order.push('decide');
        return Math.random() < 2;
      },
    });

    await expect(random()).resolves.toBe(true);

    expect(order).toEqual([
      'getRequest',
      'beforeSyncIO',
      'getEvaluationContext',
      'decide',
    ]);
  });

  it('runs for evaluate() before its flags', async () => {
    const order: string[] = [];
    setFramework(recordingBinding(order));
    const a = flag<boolean>({
      source: codeSource,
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
