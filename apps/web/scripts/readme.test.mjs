// Takes the pictures of the README and of the guide with the built app, in English. Run after changing how the app
// looks: pnpm --filter @concurrent/web readme
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DESKTOP, PHONE, holding, open, pick, until, w } from '../browser/harness.mjs';

const at = (path) => new URL(path, import.meta.url);
/** For the README and for the docs. */
const PICTURES = at('../../../docs/images/');
const font = (path) => `url(data:font/woff2;base64,${readFileSync(at(path)).toString('base64')})`;
// The app asks for Georgia, which most build machines lack. Gelasio has the same measures.
const GELASIO = ['normal', 'italic']
  .map((style) => `@font-face { font-family: Georgia; font-style: ${style}; font-weight: 400 700; src: ${font(`../node_modules/@fontsource-variable/gelasio/files/gelasio-latin-wght-${style}.woff2`)}; }`)
  .join('');
const NEWS = `@font-face { font-family: News; font-weight: 200 800; src: ${font('../node_modules/@fontsource-variable/newsreader/files/newsreader-latin-opsz-normal.woff2')}; }`;
const [mark] = /<path[^>]*>/.exec(readFileSync(at('../public/icon.svg'), 'utf8'));
const uri = (png) => `data:image/png;base64,${png.toString('base64')}`;

let browser, studio;
beforeAll(async () => {
  mkdirSync(PICTURES, { recursive: true });
  browser = await chromium.launch();
  studio = await browser.newPage({ deviceScaleFactor: 1 });
});
afterAll(() => browser.close());

/** Draws `html` with nothing behind it and saves it as WebP. */
async function save(name, width, height, html) {
  await studio.setViewportSize({ width, height });
  await studio.setContent(`<style>${NEWS} body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; position: relative; }</style>${html}`);
  await studio.evaluate(() => document.fonts.ready);
  const png = uri(await studio.screenshot({ omitBackground: true }));
  const webp = await studio.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toDataURL('image/webp', 0.88);
  }, png);
  writeFileSync(new URL(`${name}.webp`, PICTURES), Buffer.from(webp.split(',')[1], 'base64'));
}
const phone = (png, css = 'inset:0') =>
  `<img src="${uri(png)}" style="position:absolute;${css};box-sizing:border-box;width:600px;border:9px solid #0f0a0d;border-radius:64px">`;
const savePhone = (name, png) => save(name, 600, 1278, phone(png));

const grant = { view: true, vibrate: true, sound: true, shock: false, maxIntensity: 40, maxDuration: 5, cooldown: 0, games: true, webhooks: false };
function people() {
  const { space, device } = w.seed();
  const cuff = { ...device, id: 'cuff', name: 'Cuff' };
  w.devices.push(cuff);
  w.connections[0].deviceIds.push(cuff.id);
  w.keys.push({ id: 'usb', deviceId: device.id, userId: 'ada', name: 'Pixel 9', shot: null, widget: false, notice: false, cable: true, createdAt: '2026-01-01T00:00:00.000Z' });
  device.usb = true;
  const add = (id, name, general, own = {}) => w.members.push({ spaceId: space.id, userId: id, name, general, follows: [device.id, cuff.id].filter((one) => !own[one]), grants: { [device.id]: general, [cuff.id]: general, ...own } });
  add('vera', 'Vera', grant, { [cuff.id]: { ...grant, sound: false, maxIntensity: 15 } });
  add('leo', 'Leo', { ...grant, shock: true, maxIntensity: 100, maxDuration: null });
  add('noa', 'Noa', { ...grant, sound: false, maxIntensity: 25, paused: true });
  w.uses = [{ id: 1, at: new Date().toISOString(), who: 'member', name: 'Vera', app: null, mode: 'vibrate', intensity: 40, durationMs: 1500 }];
}
async function app(options, colorScheme, init) {
  const page = await open({ ...options, locale: 'en-GB', colorScheme }, { init });
  await page.addStyleTag({ content: GELASIO });
  await page.locator('.link', { hasText: 'Worn' }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const button = (page, name) => page.getByRole('button', { name, exact: true }).first();
async function pressed(page, mode, up) {
  // Vibration is there from the start.
  if (mode !== 'Vibration') await pick(page, mode);
  const { touch, at: from } = await holding(page);
  await touch.move(1, { x: from.x, y: from.y - up });
  await page.waitForTimeout(700);
  const png = await page.screenshot();
  await touch.up(1);
  return png;
}

it('takes every picture', async () => {
  people();
  const wide = await app({ ...DESKTOP, deviceScaleFactor: 1.25 }, 'light');
  await wide.waitForTimeout(300);
  await save('desktop', 1800, 1125, `<img src="${uri(await wide.screenshot())}" style="width:1800px;box-sizing:border-box;border:2px solid #cbb9ae;border-radius:22px">`);

  const dark = await app(PHONE, 'dark');
  const shock = await pressed(dark, 'Shock', 160);

  const light = await app(PHONE, 'light');
  const vibration = await pressed(light, 'Vibration', 90);
  await button(light, 'Rhythm').click();
  await savePhone('rhythm', await light.screenshot());
  await light.locator('.link').click();
  await light.getByRole('dialog').waitFor();
  await light.waitForTimeout(400);
  await savePhone('worn-sheet', await light.screenshot());
  await light.getByRole('button', { name: 'Close', exact: true }).click();

  await button(light, 'Access').click();
  await until(() => light.getByText('Noa').isVisible());
  const access = await light.screenshot();
  await savePhone('access', access);
  const go = async (row, title) => {
    await light.getByRole('link', { name: row }).first().click();
    await light.getByRole('heading', { name: title, level: 1 }).waitFor();
    await light.waitForTimeout(300);
    return light.screenshot();
  };
  await savePhone('person', await go(/^Vera/, 'Vera'));
  await savePhone('limits', await go(/^Cuff/, 'Cuff'));
  await savePhone('control', vibration);

  await button(light, 'Devices').click();
  await savePhone('device', await go(/^Collar/, 'Collar'));
  await go(/^Devices/, 'Devices');
  await savePhone('add', await go('Add', 'Add'));

  await button(dark, 'Games').click();
  await button(dark, 'Roulette').click();
  await savePhone('games', await dark.screenshot());

  await save(
    'cover',
    1800,
    900,
    `<main style="position:absolute;inset:0;border-radius:28px;overflow:hidden;background:radial-gradient(circle at 74% 55%, #5a2a1e, #1c1418 62%)">
      ${phone(access, 'left:1275px;top:150px;rotate:6deg;scale:.82;transform-origin:0 0')}${phone(shock, 'left:880px;top:95px;rotate:-5deg;scale:.86;transform-origin:0 0')}
      <section style="position:absolute;left:100px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center;color:#efe2d2;font-family:News">
        <svg viewBox="0 0 36 36" width="170" style="margin-left:-18px">${mark.replace(/stroke="#\w+"/, 'stroke="#efe2d2"').replace(/ transform="[^"]*"/, '')}</svg>
        <b style="font-weight:500;font-size:138px;line-height:1.15;letter-spacing:-.05em">ConCurrent</b>
        <span style="font-size:54px;color:#e8875f">Wrapped around your finger</span>
        <span style="font-size:31px;margin-top:22px;color:#c3b0ad">A better control UI for PiShock and OpenShock</span>
      </section></main>`,
  );
  expect(w.violations).toEqual([]);
}, 60_000);
