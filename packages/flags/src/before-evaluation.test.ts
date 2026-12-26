import { afterEach, describe, expect, it } from 'vitest';
import { codeSource, providerOf } from './__fixtures__/provider';
import { evaluate } from './evaluate';
import { flag } from './flag';
import { type FrameworkBinding, setFramework } from './lib/framework';
import { defineSource } from './source';

afterEach(() => {
  setFramework(undefined);
});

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
    async beforeEvaluation() {
      order.push('beforeEvaluation');
    },
  };
}

describe('beforeEvaluation of the framework', () => {
  it('runs before the request is read and before the code of the flag', async () => {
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
      'beforeEvaluation',
      'getRequest',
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

    expect(order).toEqual(['beforeEvaluation', 'getRequest', 'decide a']);
  });
});
