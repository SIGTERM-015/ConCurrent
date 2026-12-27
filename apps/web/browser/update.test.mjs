import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { expect, it, onTestFinished } from 'vitest';
import { linked, open, PHONE, until, w } from './harness.mjs';

// Vitest says `test`, and Vite would take that for a development build.
process.env.NODE_ENV = 'production';

/** The same app, released again with one line changed. */
async function nextRelease() {
  const outDir = mkdtempSync(join(tmpdir(), 'concurrent-web-'));
  onTestFinished(() => rmSync(outDir, { recursive: true }));
  const change = {
    name: 'next-release',
    transform: (code, id) => (id.endsWith('/main.tsx') ? code + ';document.documentElement.dataset.release = "2";' : undefined),
  };
  await build({ logLevel: 'silent', plugins: [change], build: { outDir } });
  return pathToFileURL(outDir + '/');
}

const cached = (page) =>
  page.evaluate(async () => {
    const all = {};
    for (const name of await caches.keys())
      all[name] = (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname);
    return all;
  });

it('opens offline, shows a new release at once, and never keeps private answers', async () => {
  w.seed();
  const page = await open(PHONE, { block: 'allow' });
  await linked(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await until(() => page.evaluate(() => navigator.serviceWorker.controller !== null));

  // Offline right after the first visit: the app itself still starts, and says what is wrong.
  await page.context().setOffline(true);
  await page.reload();
  await page.getByText('Se abrirá en cuanto vuelva.').waitFor();
  await page.context().setOffline(false);

  const before = await cached(page);
  w.dist = await nextRelease();
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.dataset.release)).toBe('2');
  // The browser takes about 3 s to look for the new one, and longer on a busy machine.
  const replaced = async () => {
    const names = Object.keys(await cached(page));
    return names.length === 1 && names[0] !== Object.keys(before)[0];
  };
  await expect.poll(replaced, { timeout: 12_000 }).toBe(true);

  await page.context().setOffline(true);
  await page.reload();
  await page.getByText('Se abrirá en cuanto vuelva.').waitFor();
  expect(await page.evaluate(() => document.documentElement.dataset.release)).toBe('2');

  const [files] = Object.values(await cached(page));
  expect(files.filter((f) => /api|config|clerk|^\/g\//.test(f))).toEqual([]);
  expect(files).toContain('/');
});
