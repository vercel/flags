import { withFlags } from '@flags-sdk/next/plugin';
import withVercelToolbar from '@vercel/toolbar/plugins/next';

/** @type {import('next').NextConfig} */
const nextConfig = {
  cacheComponents: true,
};

export default withFlags(withVercelToolbar()(nextConfig));
