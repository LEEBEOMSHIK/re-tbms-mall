import type { NextConfig } from 'next';
import path from 'node:path';

const nextConfig: NextConfig = {
  devIndicators: false,
  ...(process.env.MALL_STANDALONE === '1' && {output: 'standalone'}),
  outputFileTracingRoot: path.join(__dirname, '../..'),
  outputFileTracingExcludes: {
    '/*': ['../../services/api/.env', '**/.env', '**/.env.*'],
  },
  outputFileTracingIncludes: {
    '/*': ['../../workboard.md'],
    '/admin/guide/images/*': ['./guide-assets/*.jpg'],
  },
};

export default nextConfig;
