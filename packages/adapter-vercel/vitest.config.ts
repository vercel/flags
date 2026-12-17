import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  test: {
    environment: 'node',
    server: {
      deps: {
        inline: ['flags'],
      },
    },
    env: loadEnv(mode, process.cwd(), ''),
  },
}));
