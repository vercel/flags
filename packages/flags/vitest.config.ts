import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

function project(
  name: string,
  entry: string,
  include: string[],
  exclude: string[] = [],
) {
  return {
    extends: true as const,
    resolve: {
      alias: {
        'flags/framework': fileURLToPath(new URL(entry, import.meta.url)),
      },
    },
    test: { name, include, exclude },
  };
}

export default defineConfig({
  plugins: [react()],
  test: {
    projects: [
      project('next', './src/next/index.ts', ['src/next/**/*.test.ts']),
      project('sveltekit', './src/sveltekit/index.ts', [
        'src/sveltekit/**/*.test.ts',
      ]),
      project(
        'standalone',
        './src/framework.ts',
        ['src/**/*.test.{ts,tsx}'],
        ['src/next/**', 'src/sveltekit/**'],
      ),
    ],
  },
});
