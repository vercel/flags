/**
 * The state which all copies of the package in one process share. A bundler
 * can put more than one copy of the package into an application, e.g. one
 * for each layer of Next.js. With one shared state, a source of one copy
 * works with a flag of a different copy,. The runtime has its own key.
 *
 * The key contains the major version, because a different major version can
 * have a different runtime.
 */
interface SharedState {
  readonly sources: WeakSet<object>;
  readonly flags: WeakSet<object>;
  decideSource?: unknown;
}

const key = Symbol.for('flags.v5.state');
const store = globalThis as unknown as Record<symbol, SharedState | undefined>;

store[key] ??= { sources: new WeakSet(), flags: new WeakSet() };

/**
 * @internal
 */
export const sharedState: SharedState = store[key];
