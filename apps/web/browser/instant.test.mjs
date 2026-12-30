import { expect, it } from 'vitest';
import { PHONE, w, open, linked, centre, lent } from './harness.mjs';
import { chooseKind, goOn } from './people.mjs';

const GRANT = lent({ maxIntensity: 55, maxDuration: 12 });

it('shows a section at once when it is opened again, and then what changed meanwhile', async () => {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: GRANT });
  const page = await open(PHONE);
  await linked(page);
  const go = (name) => page.locator('.nav button', { hasText: name }).tap();
  await go('Acceso');
  await page.locator('.row', { hasText: 'Vera' }).waitFor();
  await go('Aparatos');
  await page.getByRole('link', { name: /^Collar/ }).tap();
  await page.getByText('Vera', { exact: true }).waitFor();
  await page.getByRole('link', { name: /^Conexión/ }).tap();
  await page.getByText('Casa').waitFor();

  let answer;
  const answered = new Promise((resolve) => (answer = resolve));
  await page.context().route(/\/(people|connections)$/, async (route) => (await answered, route.continue()));
  w.members.find((m) => m.userId === 'vera').name = 'Verónica';
  await go('Acceso');
  await page.locator('.row', { hasText: 'Vera' }).waitFor({ timeout: 500 });
  expect(await page.getByText('Cargando…').count()).toBe(0);
  // What it shows may be old, so it cannot be opened or changed yet.
  const vera = await centre(page.locator('.row', { hasText: 'Vera' }));
  await page.touchscreen.tap(vera.x, vera.y);
  await page.waitForTimeout(200);
  expect(new URL(page.url()).hash).toBe('#/access');
  await go('Aparatos');
  await page.getByRole('link', { name: /^Collar/ }).tap();
  await page.getByText('Vera', { exact: true }).waitFor({ timeout: 500 });
  await page.getByRole('link', { name: /^Conexión/ }).tap();
  await page.getByText('Casa').waitFor({ timeout: 500 });
  await go('Acceso');
  answer();
  await page.getByRole('link', { name: /^Verónica/ }).tap();
  await page.getByRole('button', { name: 'Quitar acceso' }).waitFor();
});

it('selects none of its own words, but does select a code to copy', async () => {
  w.seed();
  w.nightly = true;
  const page = await open(PHONE, { path: '/#/access' });
  await page.getByText('Nadie todavía').waitFor();
  const selected = async (locator) => {
    await locator.click({ clickCount: 3 });
    return page.evaluate(() => getSelection().toString().trim());
  };
  for (const words of [page.locator('.brand span'), page.locator('.brand small'), page.locator('h1'), page.getByText('Nadie todavía')])
    expect(await selected(words)).toBe('');
  await chooseKind(page, 'Enlace público');
  await goOn(page);
  await page.getByRole('button', { name: 'Crear enlace' }).tap();
  expect(await selected(page.locator('.code'))).toBe([...w.invitations.keys()][0]);
});

it('shows a screen whose code comes just as it is opened', async () => {
  w.seed();
  // What the page does after it draws comes late, as on a slow phone, so the code is there before the screen looks for it.
  const init = `window.__quiet = []; window.requestIdleCallback = (act) => window.__quiet.push(act);
    const later = window.setTimeout; window.requestAnimationFrame = (act) => later(() => act(performance.now()), window.__slow ?? 0);
    window.setTimeout = (act, ms, ...rest) => later(act, window.__slow && ms <= 100 ? window.__slow : ms, ...rest);`;
  const page = await open(PHONE, { init });
  await linked(page);
  let bring;
  const there = new Promise((resolve) => (bring = resolve));
  await page.route(/\/assets\/Devices-/, async (route) => (await there, route.continue()));
  const asked = page.waitForRequest(/\/assets\/Devices-/);
  await page.evaluate(() => window.__quiet.splice(0).forEach((act) => act()));
  await asked;
  await page.evaluate(() => void (window.__slow = 1500));
  await page.locator('.nav button', { hasText: 'Aparatos' }).tap();
  bring();
  await page.getByRole('link', { name: /^Collar/ }).waitFor();
});

it('says that a screen did not come without a network, brings it by itself when there is one, and leaves Control as it was', async () => {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: GRANT });
  const page = await open(PHONE, { init: 'window.requestIdleCallback = () => 0;' });
  await linked(page);
  await page.context().setOffline(true);
  const go = (name) => page.locator('.nav button', { hasText: name }).tap();
  await go('Acceso');
  await page.getByRole('heading', { name: 'Sin conexión' }).waitFor();
  await go('Control');
  await page.locator('.touch').waitFor();
  await go('Acceso');
  await page.getByRole('heading', { name: 'Sin conexión' }).waitFor();
  await page.context().setOffline(false);
  await page.getByRole('link', { name: /^Vera/ }).waitFor({ timeout: 15_000 });
});
