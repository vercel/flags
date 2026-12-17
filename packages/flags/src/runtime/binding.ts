import { binding } from 'flags/framework';
import { getFramework } from '../lib/framework';

export function framework() {
  return getFramework(binding);
}

export function isFrameworkSignal(error: unknown) {
  return framework().isFrameworkSignal(error);
}
