/**
 * Removes the framework binding of the tests for each test of the file
 * which imports this module, as in a script without a build plugin. Outside
 * of `runtime.onInvoke`, the flags then get no request.
 */
import { afterEach, beforeEach } from 'vitest';
import { setFramework } from '../src/lib/framework';

beforeEach(() => {
  setFramework(null);
});

afterEach(() => {
  setFramework(undefined);
});
