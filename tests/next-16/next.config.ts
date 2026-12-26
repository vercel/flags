import { withFlags } from '@flags-sdk/next/plugin';
import { withPrecompute } from '@flags-sdk/next-precompute/plugin';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
};

export default withPrecompute(withFlags(nextConfig));
