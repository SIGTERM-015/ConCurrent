import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { maxWorkers, slowFirst } from '../../scripts/slow-first.mts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url));

const hashOf = (...parts: (string | Uint8Array)[]) => parts.reduce((hash, part) => hash.update(part), createHash('sha256')).digest('hex').slice(0, 12);
/** What few people need, and the page brings when they do. */
const isOnUse = (name: string) => name.startsWith('assets/es-ES-');

/** Writes /sw.js with the files of this build, and in the page and there a name that changes whenever any of them does. */
function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        // The page has it inside. For browsers without import maps, each name that the code asks for leads to its file.
        const names = bundle['importmap.json'], page = bundle['index.html'];
        if (names?.type !== 'asset' || page?.type !== 'asset') throw new Error('The build has no page, or no import map');
        delete bundle['importmap.json'];
        const { imports } = JSON.parse(names.source.toString()) as { imports: Record<string, string> };
        const asked = Object.fromEntries(Object.entries(imports).filter(([name, file]) => name.endsWith('.js') && name !== file));

        // Chats read the picture of a link, the app never does. What only a nightly shows is not worth a download to the rest. And what
        // is new has to be of the release that is there, not of the one that was kept.
        const icons = readdirSync(new URL('public', import.meta.url)).filter((name) => !['nightly', 'og.jpg', 'news.json'].includes(name));
        const built = Object.values(imports).map((path) => path.slice(1));
        const files = {
          '/': '/',
          ...Object.fromEntries(built.filter((name) => !isOnUse(name)).map((name) => ['/' + name, '/' + name])),
          ...Object.fromEntries(icons.map((name) => ['/' + name, `/${name}?${hashOf(read('public/' + name))}`])),
        };
        const source = read('src/sw.js').toString(), html = page.source.toString();
        // The names of the files say what is in them.
        const build = hashOf(source, html, JSON.stringify(files), ...built.filter(isOnUse));
        page.source = html.replace('__BUILD__', build);
        // These names are the same in every version, and a page must not get half of another one. Then it loads the new one: src/ui/later.tsx.
        const named = `import "data:text/javascript,if(document.documentElement.dataset.build!=='${build}')throw Error('Another version')";\nexport * from "*";\n`;
        for (const [name, file] of Object.entries(asked)) this.emitFile({ type: 'asset', fileName: name.slice(1), source: named.replace('*";', file + '";') });
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: source.replace('__BUILD__', build).replace('__FILES__', JSON.stringify(files)).replace('__NAMES__', JSON.stringify(asked)).replace('__NAMED__', JSON.stringify(named)).replace('__ON_USE__', JSON.stringify(built.filter(isOnUse).map((name) => '/' + name))),
        });
      },
    },
  };
}

// `cf dev` takes Vite's default port, 5173. Point WORKER_URL at any other Worker. Signing in only works with one on this computer.
const worker = process.env.WORKER_URL ?? 'http://localhost:5173';
const isHere = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(worker).hostname);

/** Zod can write any schema as a JSON Schema, and every schema carries the code for it. Only MCP does that, in the Worker. */
function withoutJsonSchema(): Plugin {
  const files = /\/zod\/v4\/core\/(to-json-schema|json-schema-processors)\.js$/;
  const found = new Set<string>();
  return {
    name: 'without-json-schema',
    apply: 'build',
    transform(code, id) {
      const file = files.exec(id)?.[1];
      if (!file) return;
      found.add(file);
      const names = [...code.matchAll(/^export (?:const|function) (\w+)/gm)].map((match) => match[1]);
      return `const gone = () => { throw new Error('There is no JSON Schema in the web app'); };\nexport { ${names.map((name) => `gone as ${name}`).join(', ')}${file === 'to-json-schema' ? ', gone as process' : ''} };`;
    },
    buildEnd(error) {
      if (!error && found.size !== 2) throw new Error('Zod has its JSON Schema somewhere else now');
    },
  };
}

/** For Vitest, whose own types come with another Vite. */
const sequencer = slowFirst(['usb', 'hub', 'a11y', 'integrations', 'people', 'worn', 'setup']);
const tests = { test: { setupFiles: ['src/test-setup.ts'], sequence: { sequencer }, maxWorkers } };

// Preact needs no plugin: the automatic JSX runtime is enough, and hooks need no refresh transform.
export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    outDir: 'dist',
    target: 'es2022',
    // Each file asks for the others by a name that stays, so one that changes does not change all the rest.
    chunkImportMap: true,
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'vendor', test: /node_modules\/(preact|zod)\//, priority: 1 }, { name: 'app', tags: ['$initial'] }] } } },
  },
  plugins: [withoutJsonSchema(), serviceWorker()],
  ...tests,
  server: {
    port: 5174,
    // A session is only good where its page is, so a Worker on this computer has to see the address of this one.
    proxy: Object.fromEntries(
      ['/api', '/config'].map((path) => [path, { target: worker, ws: true, changeOrigin: !isHere }]),
    ),
  },
});
