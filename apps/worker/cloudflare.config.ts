import { existsSync } from 'node:fs';
import { URL } from 'node:url';
import { bindings, defineConfig, exports } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

const webBuilt = existsSync(new URL('../web/dist/index.html', import.meta.url));

export default defineConfig({
  worker: {
    name: 'concurrent',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint,
    exports: { DeviceSession: exports.durableObject({ storage: 'sqlite' }) },
    assets: webBuilt
      ? {
          notFoundHandling: 'single-page-application',
          runWorkerFirst: ['/api/*', '/healthz', '/openapi.json', '/mcp', '/hooks/*'],
        }
      : undefined,
    env: {
      VERSION: bindings.text(process.env.CONCURRENT_VERSION ?? '0.0.0-dev'),
      DB: bindings.d1({ name: 'concurrent' }),
      SESSIONS: bindings.durableObject({ worker: 'concurrent', exportName: 'DeviceSession' }),
      CLERK_ISSUER: bindings.text(process.env.CLERK_ISSUER ?? ''),
      CLERK_JWKS_URL: bindings.text(process.env.CLERK_JWKS_URL ?? ''),
      CREDENTIALS_KEY: bindings.secret(),
      GUEST_TOKEN_SECRET: bindings.secret(),
      ASSETS: webBuilt ? bindings.assets() : undefined,
    },
  },
});
