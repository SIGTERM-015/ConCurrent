import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { afterAll, expect, it, onTestFinished } from 'vitest';
import { DESKTOP, holding, linked, open, PHONE, sending, told, until, usbHub, w } from './harness.mjs';

// Vitest says `test`, and Vite would take that for a development build.
process.env.NODE_ENV = 'production';

/** The same app, released again with a line changed in what loads first and another in a screen. The files of the one before are not on the server any more. */
let next;
const nextRelease = () => (next ??= release());
async function release() {
  const outDir = mkdtempSync(join(tmpdir(), 'concurrent-web-'));
  const change = {
    name: 'next-release',
    transform: (code, id) => (/\/(main|screens\/Access)\.tsx$/.test(id) ? code + ';document.documentElement.dataset.release = "2";' : undefined),
  };
  await build({ logLevel: 'silent', plugins: [change], build: { outDir } });
  return pathToFileURL(outDir + '/');
}
afterAll(async () => next && rmSync(await next, { recursive: true }));

const released = (page) => page.evaluate(() => document.documentElement.dataset.release);
/** It is in the new version. */
const goes = (page, timeout = 12_000) => expect.poll(() => released(page).catch(() => null), { timeout }).toBe('2');
const controlled = (page) => until(() => page.evaluate(() => navigator.serviceWorker.controller !== null), 'the worker has the page');
/** Its files are all there, and it is the one that answers. */
const arrived = (page) => expect.poll(() => page.evaluate(() => window.__arrived), { timeout: 12_000 }).toBe(true);
const see = (page, hidden) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
const strip = (page) => page.getByText('Hay una versión nueva.');
/** Nothing is brought before somebody opens it, as in a tab that was never quiet. */
// The clock of a test would put its own over it.
const NEVER_QUIET = "Object.defineProperty(window, 'requestIdleCallback', { get: () => () => 0, set() {} });";
/** Whether this page asked for the code of a screen. What its worker keeps is something else. */
const has = (page, screen) => page.evaluate((name) => performance.getEntriesByType('resource').some(({ name: url }) => url.includes(`/assets/${name}-`)), screen);
/** A page with the worker in charge and a clock that can go forward. */
async function visit(path = '/', { init = '', ...options } = {}) {
  const page = await open(options.look ?? PHONE, { block: 'allow', path: '/g/none', init: `${init};navigator.serviceWorker.addEventListener('controllerchange', () => (window.__arrived = window.__second), {});` });
  await page.clock.install();
  await page.goto(w.origin + path);
  await controlled(page);
  await page.evaluate(() => (window.__second = true));
  return page;
}
/** The tab was away for a long time, and meanwhile there is another version. */
async function away(page) {
  w.dist = await nextRelease();
  await see(page, true);
  await page.clock.fastForward(11 * 60_000);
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

it('does not load the page again after the first visit, and brings the Spanish of the sign-in form only to who reads it', async () => {
  w.seed();
  const page = await open({ ...PHONE, locale: 'en-GB' }, { block: 'allow' });
  await page.evaluate(() => (window.__same = true));
  await controlled(page);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__same)).toBe(true);
  expect(w.requests.filter(({ path }) => path.includes('es-ES'))).toEqual([]);
  expect(Object.values(await cached(page)).flat().filter((path) => path.includes('es-ES'))).toEqual([]);
});

it('takes only what changed of a new version', async () => {
  w.seed();
  const page = await visit();
  await linked(page);
  // What few need is kept from the first time that it goes through the worker.
  await page.reload();
  await linked(page);
  const [before] = Object.values(await cached(page));
  await away(page);
  w.requests.length = 0;
  await see(page, false);
  await goes(page);
  await linked(page);
  const taken = [...new Set(w.requests.map(({ path }) => path).filter((path) => /^\/(assets\/|icon|badge|manifest)/.test(path)))];
  expect(taken.map((path) => path.replace(/-[\w-]{8}\./, '.')).sort()).toEqual(['/assets/Access.js', '/assets/index.js']);
  expect(before.length).toBeGreaterThan(20);
});

it('an old tab opens a screen that it never had, with its own files, once the server has only the new ones', async () => {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: device.grant });
  const page = await visit('/', { init: NEVER_QUIET });
  await linked(page);
  w.dist = await nextRelease();
  // Another tab brings the new version, and its worker is in charge of both.
  const other = await page.context().newPage();
  await other.goto(w.origin);
  await arrived(page);
  // It clears the files of the others a little after it takes over.
  await until(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).active.state === 'activated'), 'the new worker is done');
  expect(await released(other)).toBe('2');
  expect(Object.keys(await cached(page))).toHaveLength(2);
  expect([await has(page, 'Access'), await has(page, 'Devices')]).toEqual([false, false]);
  await page.getByRole('button', { name: 'Acceso', exact: true }).click();
  await page.getByRole('link', { name: /^Vera/ }).waitFor();
  expect(await released(page)).toBeUndefined();
  // Also without a network, and what is of the old one goes with its last tab.
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Aparatos', exact: true }).click();
  await page.getByRole('link', { name: /^Collar/ }).waitFor();
  await page.context().setOffline(false);
  await page.close();
  await other.reload();
  await until(async () => Object.keys(await cached(other)).length === 1, 'the old files are gone');
});

it('goes to the new version also while the worker of the old one is busy, which keeps the new one waiting', async () => {
  w.seed();
  const page = await visit();
  await linked(page);
  w.hangs = /never/;
  await page.evaluate(() => void fetch('/assets/never.js').catch(() => {}));
  await until(() => w.requests.some(({ path }) => path === '/assets/never.js'));
  await away(page);
  await see(page, false);
  await goes(page);
  await linked(page);
});

/** The page as a browser without import maps sees it: it asks for each file by the name that is in the code. */
async function withoutMaps() {
  const old = mkdtempSync(join(tmpdir(), 'concurrent-web-'));
  onTestFinished(() => rmSync(old, { recursive: true }));
  cpSync(w.dist, old, { recursive: true });
  const html = readFileSync(join(old, 'index.html'), 'utf8'), without = html.replace(/<script type="importmap">.*?<\/script>/, '');
  expect(without).not.toBe(html);
  writeFileSync(join(old, 'index.html'), without);
  return pathToFileURL(old + '/');
}

it.each([['', false], [', in a browser without import maps', true]])('an old tab without a worker goes to the new version when its files are gone, on the screen that was asked for%s', async (_, old) => {
  w.seed();
  if (old) w.dist = await withoutMaps();
  const page = await open(PHONE, { init: NEVER_QUIET });
  await linked(page);
  expect(await has(page, 'Access')).toBe(false);
  w.dist = await nextRelease();
  await page.getByRole('button', { name: 'Acceso', exact: true }).click();
  await goes(page);
  await page.getByRole('heading', { name: 'Acceso', level: 1 }).waitFor();
  // The whole page is of that one, and not a part of it inside the old page.
  expect(await page.evaluate(() => document.documentElement.dataset.build)).toBe(/data-build="(\w+)"/.exec(readFileSync(new URL('index.html', w.dist), 'utf8'))[1]);
});

it('an old tab without its files waits for the hub of this computer to be quiet, and does not load again once somebody left the screen', async () => {
  const { device } = w.seed({ linked: false });
  const page = await open(DESKTOP, { path: '/g/none', init: `${NEVER_QUIET}${usbHub()}` });
  await page.clock.install();
  await page.goto(`${w.origin}/#/devices/${device.id}/connection`);
  for (const name of ['Añadir', 'USB']) await page.getByRole('link', { name, exact: true }).click();
  await page.getByRole('button', { name: /^Shocker 420/ }).click();
  await page.locator('.row [role="status"]', { hasText: 'Conectado' }).waitFor();
  w.dist = await nextRelease();
  w.order(device.id, { type: 'pulse', mode: 'vibrate', intensity: 5, ms: 1000, at: await page.evaluate(() => Date.now()) });
  // The hub has it by now, and not only the server.
  await until(async () => (await told(page)).some(({ line }) => line.includes('"vibrate"')), 'the hub vibrates');
  expect(await has(page, 'Access')).toBe(false);
  const access = () => page.getByRole('button', { name: 'Acceso', exact: true }).click();
  await access();
  await page.getByRole('heading', { name: 'Cargando' }).waitFor();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await linked(page);
  await page.clock.fastForward(61_000);
  await page.waitForTimeout(500);
  expect(await released(page)).toBeUndefined();
  await access();
  await goes(page);
  await page.getByRole('heading', { name: 'Acceso', level: 1 }).waitFor();
});

it('never goes to the new version under a finger, and does once nobody touches it', async () => {
  w.seed();
  const page = await visit();
  await linked(page);
  await away(page);
  const { touch } = await holding(page);
  await see(page, false);
  await arrived(page);
  await page.waitForTimeout(6000);
  await sending(page);
  expect(await released(page)).toBeUndefined();
  expect(await strip(page).count()).toBe(0);
  await touch.up(1);
  await strip(page).waitFor();
  expect(await released(page)).toBeUndefined();
  await page.clock.fastForward(61_000);
  // At the first try: the next one is 5 seconds later.
  await goes(page, 4000);
  await linked(page);
});

it('does not lose what somebody is typing, and lets them go when they want', async () => {
  const { device } = w.seed();
  const page = await visit(`/#/devices/${device.id}/name`);
  const name = page.getByRole('textbox', { name: 'Nombre' });
  await name.fill('Collar nuevo');
  await away(page);
  await see(page, false);
  await arrived(page);
  await strip(page).waitFor();
  await page.clock.fastForward(120_000);
  await page.waitForTimeout(500);
  expect(await name.inputValue()).toBe('Collar nuevo');
  expect(await released(page)).toBeUndefined();
  await page.getByRole('button', { name: 'Actualizar' }).click();
  await goes(page);
});

it('unplugs the hub of this computer for it only with somebody in front, and not while it is in use', async () => {
  const { device } = w.seed({ linked: false });
  const page = await visit(`/#/devices/${device.id}/connection`, { look: DESKTOP, init: usbHub() });
  for (const name of ['Añadir', 'USB']) await page.getByRole('link', { name, exact: true }).click();
  await page.getByRole('button', { name: /^Shocker 420/ }).click();
  await page.locator('.row [role="status"]', { hasText: 'Conectado' }).waitFor();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await linked(page);
  await away(page);
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await arrived(page);
  await page.clock.fastForward(20_000);
  await page.waitForTimeout(500);
  expect(await released(page)).toBeUndefined();
  await until(() => w.cables.size > 0, 'the relay is back');
  // By the clock of the page, or it would be one that the network held back.
  w.order(device.id, { type: 'pulse', mode: 'vibrate', intensity: 5, ms: 1000, at: await page.evaluate(() => Date.now()) });
  await see(page, false);
  await page.waitForTimeout(6000);
  expect(await released(page)).toBeUndefined();
  await page.clock.fastForward(61_000);
  await goes(page);
  await until(() => w.cables.size > 0, 'the hub is back');
});

it('opens in a browser without import maps, such as the one inside an old Android', async () => {
  w.seed();
  w.dist = await withoutMaps();
  const page = await open(PHONE);
  await linked(page);
  await page.getByRole('button', { name: 'Acceso', exact: true }).click();
  await page.getByText('Nadie todavía').waitFor();
});
