import { existsSync } from 'node:fs';
import { URL } from 'node:url';
import { bindings, defineConfig, exports, triggers } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

const webBuilt = existsSync(new URL('../web/dist/index.html', import.meta.url));

export default defineConfig({
  worker: {
    name: 'concurrent',
    compatibilityDate: '2026-12-01',
    // The second makes a request to this same zone go in by the front door, like anybody's. Integrations choose an address to be read.
    compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
    entrypoint,
    triggers: [triggers.scheduled({ schedule: '17 4 * * *' })],
    // The address of a link has its code, so Cloudflare must not keep the requests, also when somebody turns the logs on here.
    observability: { logs: { enabled: false, invocationLogs: false } },
    exports: { DeviceSession: exports.durableObject({ storage: 'sqlite' }), HubSession: exports.durableObject({ storage: 'sqlite' }), AccountBudget: exports.durableObject({ storage: 'sqlite' }) },
    // Hostnames on zones of the same Cloudflare account. DNS and certificates are created on deploy.
    domains: process.env.CONCURRENT_DOMAINS?.split(','),
    // Off by default once there is a domain, which would cut off whoever uses this address.
    workersDev: true,
    assets: webBuilt
      ? {
          notFoundHandling: 'single-page-application',
          runWorkerFirst: [
            '/',
            '/g/*',
            '/privacy',
            '/terms',
            '/api/*',
            '/healthz',
            '/config',
            '/openapi.json',
            '/llms.txt',
            '/.well-known/*',
            '/oauth/*',
            '/mcp',
            '/hooks/*',
            '/b/*',
            // The hubs of this server.
            '/1',
            '/1/*',
            '/2/*',
          ],
        }
      : undefined,
    env: {
      VERSION: bindings.text(process.env.CONCURRENT_VERSION ?? '0.0.0-dev'),
      DB: bindings.d1({ name: 'concurrent' }),
      SESSIONS: bindings.durableObject({ worker: 'concurrent', exportName: 'DeviceSession' }),
      HUBS: bindings.durableObject({ worker: 'concurrent', exportName: 'HubSession' }),
      ACCOUNTS: bindings.durableObject({ worker: 'concurrent', exportName: 'AccountBudget' }),
      // Public, but a secret so that an update keeps the deployed value instead of blanking it.
      CLERK_PUBLISHABLE_KEY: bindings.secret(),
      PISHOCK_BASE_URL: bindings.text(process.env.PISHOCK_BASE_URL ?? ''),
      OPENSHOCK_BASE_URL: bindings.text(process.env.OPENSHOCK_BASE_URL ?? ''),
      ANDROID_CERT_SHA256: bindings.text(process.env.ANDROID_CERT_SHA256 ?? ''),
      CONTACT: bindings.text(process.env.CONTACT ?? ''),
      CREDENTIALS_KEY: bindings.secret(),
      GUEST_TOKEN_SECRET: bindings.secret(),
      ASSETS: webBuilt ? bindings.assets() : undefined,
    },
  },
});
