import { bindings, defineConfig } from 'cf/config';

import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

// CONCURRENT_VERSION is stamped by the release workflow; a local build is a dev build.
export default defineConfig({
  worker: {
    name: 'concurrent',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint,
    env: {
      VERSION: bindings.text(process.env.CONCURRENT_VERSION ?? '0.0.0-dev'),
    },
  },
});
