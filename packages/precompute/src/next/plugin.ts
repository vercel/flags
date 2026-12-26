import type { NextConfig } from 'next';
import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
} from 'next/constants.js';
import { checkedRewrites, precomputedRoutes } from './routes';

type ConfigFunction<T> = (
  phase: string,
  context: { defaultConfig: T },
) => T | Promise<T>;

/** Check [=group] routes and supply their templates to withPrecomputed. */
export function withPrecomputedRoutes<T extends object>(
  config: T | ConfigFunction<T>,
  { dir = process.cwd() }: { dir?: string } = {},
): ConfigFunction<T> {
  return async (phase, context) => {
    const resolved =
      typeof config === 'function'
        ? await (config as ConfigFunction<T>)(phase, context)
        : config;
    if (
      phase !== PHASE_DEVELOPMENT_SERVER &&
      phase !== PHASE_PRODUCTION_BUILD
    ) {
      return resolved;
    }

    const next: NextConfig = resolved;
    const routes = await precomputedRoutes(dir, next);
    if (!routes) {
      return resolved;
    }
    return {
      ...resolved,
      env: { ...next.env, FLAGS_PRECOMPUTED_ROUTES: JSON.stringify(routes) },
      ...(next.rewrites && {
        rewrites: checkedRewrites(next.rewrites, routes),
      }),
    };
  };
}
