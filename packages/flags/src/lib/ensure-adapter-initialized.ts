import type { Adapter } from '../types';

const adapterInitializationCache = new WeakMap<object, Promise<void>>();

export async function ensureAdapterInitialized(
  adapter: Pick<Adapter<unknown, unknown>, 'initialize'>,
): Promise<void> {
  if (!adapter.initialize) return;

  let initialization = adapterInitializationCache.get(adapter);
  if (!initialization) {
    initialization = adapter.initialize();
    adapterInitializationCache.set(adapter, initialization);
  }

  try {
    await initialization;
  } catch (error) {
    adapterInitializationCache.delete(adapter);
    throw error;
  }
}
