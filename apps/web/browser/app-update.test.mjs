import { expect, it } from 'vitest';
import { linked, open, PHONE, shot, w } from './harness.mjs';

const url = 'https://github.com/SIGTERM-015/ConCurrent/releases/download/v0.2.0-nightly.1/concurrent.apk';
const releases = (revision) => [{ prerelease: true, assets: [{ label: `Android app, revision ${revision}`, browser_download_url: url }] }];
const app = '/?android=0&app=nightly&version=0.1.0-nightly.1&revision=12';

/** GitHub, for a page that is about to open. */
async function visit(path, revision, options = PHONE) {
  const page = await open(options, { path: '/g/none' });
  let asked = 0;
  await page.route('https://api.github.com/**', (route) => (asked++, route.fulfill({ json: releases(revision), headers: { 'access-control-allow-origin': '*' } })));
  await page.goto(w.origin + path);
  await linked(page);
  return { page, asked: () => asked };
}
const strip = (page) => page.getByText('Hay una versión nueva.');

for (const [size, options] of [['phone', PHONE], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`offers a newer Android app, until told later (${size})`, async () => {
    w.seed();
    const { page } = await visit(app, 13, options);
    await strip(page).waitFor();
    expect(new URL(page.url()).search).toBe('');
    expect(await page.getByRole('link', { name: 'Descargar' }).getAttribute('href')).toBe(url);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await shot(page, `actualizar-${size}`);
    await page.getByRole('button', { name: 'Luego' }).click();
    await strip(page).waitFor({ state: 'detached' });
    await page.reload();
    await linked(page);
    await page.getByRole('button', { name: 'Tu cuenta' }).click();
    expect(await page.getByRole('link', { name: /Actualizar la app/ }).getAttribute('href')).toBe(url);
    expect(await strip(page).count()).toBe(0);
  });

it('does not send the stable app to a nightly, which is another app', async () => {
  w.seed();
  const { page, asked } = await visit(app.replace('&app=nightly', ''), 13);
  await page.waitForTimeout(300);
  expect(asked()).toBe(1);
  expect(await strip(page).count()).toBe(0);
});

it('says nothing when the app is the same, and does not even ask in a browser', async () => {
  w.seed();
  const same = await visit(app, 12);
  await same.page.waitForTimeout(300);
  expect(same.asked()).toBe(1);
  expect(await strip(same.page).count()).toBe(0);
  const browser = await visit('/', 13);
  await browser.page.waitForTimeout(300);
  expect(browser.asked()).toBe(0);
});
