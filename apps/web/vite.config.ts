import { defineConfig } from 'vite';

// Preact needs no plugin: the automatic JSX runtime is enough, and hooks need no refresh transform.
export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: { outDir: 'dist', target: 'es2022' },
  server: { proxy: { '/api': { target: 'http://localhost:8787', ws: true } } },
});
