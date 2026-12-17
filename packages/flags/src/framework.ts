import type { FrameworkBinding } from './lib/framework';

export {
  decryptFlagDefinitions,
  decryptFlagValues,
  decryptOverrides,
  encryptFlagDefinitions,
  encryptFlagValues,
  encryptOverrides,
} from './lib/crypto';

async function missingRequest(): Promise<never> {
  throw new Error(
    'flags: Pass a request or configure the framework plugin to read the current request.',
  );
}

export const binding: FrameworkBinding = {
  name: 'standalone',
  getHeaders: missingRequest,
  getRequest: missingRequest,
  isFrameworkSignal: () => false,
};

export const createHandle: typeof import('./sveltekit').createHandle = () => {
  throw new Error(
    'flags: Configure @flags-sdk/sveltekit/vite to use createHandle.',
  );
};
