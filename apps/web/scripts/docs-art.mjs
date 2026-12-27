// Renders the fingerprint and the paper grain of the app for the docs site, as images without a colour of their own.
// Run after changing src/ui/ink.ts: node scripts/docs-art.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const at = (path) => new URL(path, import.meta.url);
const server = await createServer({ root: at('..').pathname, logLevel: 'error', server: { port: 5198 } });
await server.listen();
const browser = await chromium.launch();
const page = await browser.newPage();
await page.route('**/art', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
await page.goto('http://localhost:5198/art');
const { print, grain } = await page.evaluate(async () => {
  const { applyGrain, printCanvas } = await import('/src/ui/ink.ts');
  applyGrain();
  return {
    print: printCanvas().toDataURL('image/webp', 0.8),
    grain: /url\((.+)\)/.exec(document.documentElement.style.getPropertyValue('--grain'))[1],
  };
});
const out = at('../../docs/src/assets/art/');
await mkdir(out, { recursive: true });
for (const [name, url] of [['print.webp', print], ['grain.png', grain]]) await writeFile(new URL(name, out), Buffer.from(url.split(',')[1], 'base64'));
await browser.close();
await server.close();
