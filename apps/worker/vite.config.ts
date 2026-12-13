import { existsSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

const web = new URL('../web/dist/', import.meta.url);
export default defineConfig({
  publicDir: existsSync(new URL('index.html', web)) ? fileURLToPath(web) : false,
  plugins: [cloudflare()],
});
