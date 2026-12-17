import type { NextConfig } from 'next';

const binding = 'flags/bindings/next';

type ConfigFactory<T> = (
  phase: string,
  context: { defaultConfig: T },
) => T | Promise<T>;

/** Bind imports from flags to Next.js in both routers and in middleware. */
export function withFlags<T extends object>(
  config: ConfigFactory<T>,
): ConfigFactory<T>;
export function withFlags<T extends object>(config: T): T;
export function withFlags(): NextConfig;
export function withFlags(
  config: NextConfig | ConfigFactory<NextConfig> = {},
): NextConfig | ConfigFactory<NextConfig> {
  if (typeof config === 'function') {
    return async (phase, context) => withFlags(await config(phase, context));
  }
  return {
    ...config,
    // The alias must reach the import inside flags, including on the server.
    transpilePackages: Array.from(
      new Set([...(config.transpilePackages ?? []), 'flags']),
    ),
    turbopack: {
      ...config.turbopack,
      resolveAlias: {
        ...config.turbopack?.resolveAlias,
        'flags/framework': binding,
      },
    },
    webpack(input, context) {
      const output = config.webpack ? config.webpack(input, context) : input;
      output.resolve.alias['flags/framework$'] = binding;
      return output;
    },
  };
}
