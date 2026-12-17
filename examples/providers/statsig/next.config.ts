import { withFlags } from '@flags-sdk/next/plugin';
import { withVercelToolbar } from '@vercel/toolbar/plugins/next';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {};

export default withFlags(withVercelToolbar()(nextConfig));
