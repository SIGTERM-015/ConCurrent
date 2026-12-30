import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { maxWorkers, slowFirst } from '../../scripts/slow-first.mts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url));

/** Writes /sw.js with the files of this build and a name that changes whenever any of them does. */
function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        // Chats read the picture of a link, the app never does. What only a nightly shows is not worth a download to the rest. And what
        // is new has to be of the release that is there, not of the one that was kept.
        const icons = readdirSync(new URL('public', import.meta.url)).filter((name) => !['nightly', 'og.jpg', 'news.json'].includes(name));
        const source = read('src/sw.js').toString();
        const hash = createHash('sha256').update(source);
        for (const file of Object.values(bundle)) hash.update(file.type === 'chunk' ? file.code : file.source);
        for (const icon of icons) hash.update(read('public/' + icon));
        const built = Object.keys(bundle).filter((name) => name !== 'index.html');
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: source
            .replace('__BUILD__', hash.digest('hex').slice(0, 12))
            .replace('__FILES__', JSON.stringify(['/', ...[...built, ...icons].map((name) => '/' + name)])),
        });
      },
    },
  };
}

// `cf dev` takes Vite's default port, 5173. Point WORKER_URL at any other Worker. Signing in only works with one on this computer.
const worker = process.env.WORKER_URL ?? 'http://localhost:5173';
const isHere = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(worker).hostname);

/** For Vitest, whose own types come with another Vite. */
const sequencer = slowFirst(['usb', 'hub', 'a11y', 'integrations', 'people', 'worn', 'setup']);
const tests = { test: { setupFiles: ['src/test-setup.ts'], sequence: { sequencer }, maxWorkers } };

// Preact needs no plugin: the automatic JSX runtime is enough, and hooks need no refresh transform.
export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: { outDir: 'dist', target: 'es2022' },
  plugins: [serviceWorker()],
  ...tests,
  server: {
    port: 5174,
    // A session is only good where its page is, so a Worker on this computer has to see the address of this one.
    proxy: Object.fromEntries(
      ['/api', '/config'].map((path) => [path, { target: worker, ws: true, changeOrigin: !isHere }]),
    ),
  },
});
