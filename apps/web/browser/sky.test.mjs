import { expect, it } from 'vitest';
import { centre, DESKTOP, fingers, linked, open, PHONE, shot, until, w } from './harness.mjs';

const sky = (page) => page.evaluate(() => document.documentElement.dataset.sky);
const icon = (page) => page.locator('link[rel="icon"]').getAttribute('href');
const look = async (page) => {
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await page.getByRole('link', { name: /^Aspecto/ }).tap();
  await page.getByRole('heading', { name: 'Aspecto', level: 1 }).waitFor();
};
const control = (page) => page.getByRole('button', { name: 'Control' }).tap();
const choice = (page) => page.getByRole('group', { name: 'Cielo' });
async function pull(page, by) {
  const touch = await fingers(page);
  const { x, y } = await centre(page.locator('.moon'));
  await touch.down(1, { x, y });
  for (const part of [0.3, 0.6, 1]) await touch.move(1, { x, y: y + by * part });
  return touch;
}

it('finds the aurora behind the clouds, and then lets choose', async () => {
  w.nightly = true;
  w.seed();
  const page = await open();
  await linked(page);
  expect(await sky(page)).toBe('dusk');
  await shot(page, 'sky-dusk');
  await look(page);
  expect(await choice(page).count()).toBe(0);
  await control(page);

  const half = await pull(page, 25);
  await half.up(1);
  expect(await sky(page)).toBe('dusk');

  const whole = await pull(page, 60);
  await shot(page, 'sky-moon-down');
  await whole.up(1);
  await page.getByText('Has encontrado la aurora.').waitFor();
  expect([await sky(page), await icon(page)]).toEqual(['aurora', '/nightly/aurora/icon.svg']);
  await page.waitForTimeout(1000);
  await shot(page, 'sky-aurora');

  await page.reload();
  await linked(page);
  expect(await sky(page)).toBe('aurora');

  // The same again brings the first one back, and once more the second. Only the first time is news.
  const back = await pull(page, 60);
  await shot(page, 'sky-aurora-back');
  await back.up(1);
  expect([await sky(page), await icon(page)]).toEqual(['dusk', '/nightly/icon.svg']);
  await page.waitForTimeout(1000);
  await shot(page, 'sky-dusk-again');
  await (await pull(page, 60)).up(1);
  expect(await sky(page)).toBe('aurora');
  expect(await page.getByText('Has encontrado la aurora.').count()).toBe(0);
  // Right away: the pull does not swallow the next tap.
  await look(page);
  await shot(page, 'sky-account');
  await choice(page).getByRole('button', { name: 'Atardecer' }).tap();
  expect([await sky(page), await icon(page)]).toEqual(['dusk', '/nightly/icon.svg']);
  // Both stay to choose from.
  await control(page);
  await page.reload();
  await linked(page);
  await look(page);
  expect(await choice(page).getByRole('button', { pressed: true }).innerText()).toBe('Atardecer');
});

it('has mist and no line under either sky', async () => {
  w.nightly = true;
  w.seed();
  const page = await open(DESKTOP);
  await linked(page);
  const edge = () =>
    page.evaluate(() => {
      const top = document.querySelector('.top');
      const { height, backgroundImage } = getComputedStyle(top, '::after');
      return [getComputedStyle(top).borderBottomColor, height, backgroundImage];
    });
  const mist = ['rgba(0, 0, 0, 0)', '14px', 'linear-gradient(rgb(246, 240, 226), rgba(0, 0, 0, 0))'];
  expect(await edge()).toEqual(mist);
  await page.evaluate(() => localStorage.setItem('concurrent-sky', 'aurora'));
  await page.reload();
  await linked(page);
  expect(await sky(page)).toBe('aurora');
  expect(await edge()).toEqual(mist);
});

it('downloads the other sky only when the moon is touched', async () => {
  w.nightly = true;
  w.seed();
  const page = await open();
  const asked = [];
  page.on('request', (r) => r.url().endsWith('.webp') && asked.push(new URL(r.url()).pathname));
  await page.reload();
  await linked(page);
  await until(() => asked.length === 2);
  expect(asked.sort()).toEqual(['/nightly/clouds-light-phone.webp', '/nightly/sky-light-phone.webp']);
  const touch = await pull(page, 25);
  await until(() => asked.length === 4);
  expect(asked.sort().slice(0, 2)).toEqual(['/nightly/aurora/lights-light-phone.webp', '/nightly/aurora/night-light-phone.webp']);
  await touch.up(1);
  expect(await sky(page)).toBe('dusk');
});

// A picture bigger than it is drawn only takes memory: 4 bytes for each pixel, whatever its file weighs.
it.each([
  ['a phone', { ...PHONE, deviceScaleFactor: 3 }, 'phone', 480],
  ['a phone on its side', { ...PHONE, viewport: { width: 844, height: 390 }, deviceScaleFactor: 3 }, 'side', 960],
  ['a computer', DESKTOP, '1x', 1680],
  ['a computer with a dense screen', { ...DESKTOP, deviceScaleFactor: 2 }, '2x', 1680],
])('has as many pixels as %s shows', async (_, options, size, wide) => {
  w.nightly = true;
  w.seed();
  const page = await open(options);
  await linked(page);
  const [url, drawn] = await page.locator('.sky .air').evaluate((el) => [/url\("(.+)"\)/.exec(getComputedStyle(el).backgroundImage)[1], el.getBoundingClientRect().height]);
  expect(new URL(url).pathname).toBe(`/nightly/sky-light-${size}.webp`);
  const pixels = await page.evaluate(async (src) => {
    const image = Object.assign(new Image(), { src });
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  }, url);
  const scale = options.deviceScaleFactor ?? 1;
  expect(pixels).toEqual([wide * scale, drawn * scale]);
});

it('works with a mouse and in the dark', async () => {
  w.nightly = true;
  w.seed();
  const page = await open({ ...DESKTOP, colorScheme: 'dark' });
  await linked(page);
  await shot(page, 'sky-dusk-desktop');
  const { x, y } = await centre(page.locator('.moon'));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 60, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => sky(page)).toBe('aurora');
  await page.waitForTimeout(1000);
  await shot(page, 'sky-aurora-desktop');
});

it('asks the nightly app for the icon', async () => {
  w.nightly = true;
  w.seed();
  const page = await open(PHONE, { path: '/?android=0&app=nightly&version=0.1.0-nightly.1&revision=0' });
  await linked(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  const asked = new Promise((done) => cdp.on('Page.frameRequestedNavigation', ({ url }) => done(url)));
  await (await pull(page, 60)).up(1);
  expect(await asked).toBe('intent://icon/aurora#Intent;scheme=concurrent;package=app.concurrent.android.nightly;end');
});

it('is not in a stable version', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  expect([await sky(page), await page.locator('.sky').count(), await icon(page)]).toEqual([undefined, 0, '/icon.svg']);
});
