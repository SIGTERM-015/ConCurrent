import { expect, it } from 'vitest';
import { DESKTOP, PHONE, holding, linked, open, shot, until, w } from './harness.mjs';

const LIGHT = 'rgb(246, 240, 226)', DARK = 'rgb(28, 20, 24)';
const paper = (page) => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
const bar = (page) => page.locator('meta[name="theme-color"]').getAttribute('content');
/** How light the ink of the big print is, from 0 to 255. */
const ink = (page) =>
  page.locator('.touch canvas').evaluate((c) => {
    const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    let sum = 0, n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 40) (sum += data[i]), n++;
    return n && sum / n;
  });

it('goes with the system, also when it changes while open', async () => {
  w.seed();
  const page = await open({ ...PHONE, colorScheme: 'dark' });
  await linked(page);
  expect([await paper(page), await bar(page)]).toEqual([DARK, '#1c1418']);
  await until(async () => (await ink(page)) > 180);
  await page.emulateMedia({ colorScheme: 'light' });
  await until(async () => (await paper(page)) === LIGHT);
  expect(await bar(page)).toBe('#f6f0e2');
  await until(async () => (await ink(page)) < 110);
});

it('keeps what the person chose, whatever the system says, from the first paint', async () => {
  w.seed();
  const page = await open({ ...PHONE, colorScheme: 'light' });
  await linked(page);
  const choose = async (name) => {
    await page.getByRole('button', { name: 'Tu cuenta' }).click();
    await page.getByRole('button', { name, exact: true }).click();
  };
  await choose('Oscuro');
  expect(await paper(page)).toBe(DARK);
  await page.route('**/assets/*.js', (route) => route.abort());
  await page.reload();
  expect(await paper(page)).toBe(DARK);
  await page.unroute('**/assets/*.js');
  await page.reload();
  await linked(page);
  expect(await paper(page)).toBe(DARK);
  await choose('Automático');
  expect(await paper(page)).toBe(LIGHT);
});

it('shows one light for the link, green or red, and nothing to press', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const light = () => page.locator('.link .dot').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await light()).toBe('rgb(76, 127, 58)');
  expect(await page.locator('.link').evaluate((el) => el.closest('button') ?? el.querySelector('button'))).toBe(null);
  await page.context().setOffline(true);
  w.drop();
  await page.locator('.link', { hasText: 'Sin conexión' }).waitFor();
  expect(await light()).toBe('rgb(179, 38, 30)');
  await shot(page, 'sin-enlace-phone');
  await page.context().setOffline(false);
  await linked(page);
});

it('looks right in the dark', async () => {
  const { space, device } = w.seed();
  device.name = 'Sigkill';
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: { view: true, vibrate: true, sound: true, shock: false, maxIntensity: 40, maxDuration: 5, cooldown: 0, games: true, webhooks: false } } });
  for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP]]) {
    const page = await open({ ...options, colorScheme: 'dark' });
    await linked(page);
    await shot(page, `oscuro-control-${size}`);
    // The tail of a "g" stays inside the box of the name.
    expect(await page.locator('.name').evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return getComputedStyle(el).overflow === 'visible' || el.clientHeight >= range.getBoundingClientRect().height - 1;
    })).toBe(true);
    await page.getByRole('button', { name: 'Tu cuenta' }).click();
    await page.locator('dialog').getByText('ada@example.test').waitFor();
    await shot(page, `oscuro-cuenta-${size}`);
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await page.getByRole('button', { name: 'Juegos' }).click();
    await shot(page, `oscuro-juegos-${size}`);
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
    for (const name of ['Acceso', 'Aparatos']) {
      await page.getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(150);
      await shot(page, `oscuro-${name.toLowerCase()}-${size}`);
    }
    await page.locator('.side .row').first().click();
    await shot(page, `oscuro-aparato-${size}`);
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
    if (size === 'desktop') continue;
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    for (const mode of ['Vibración', 'Electro']) {
      await page.getByRole('button', { name: mode, exact: true }).click();
      const { touch, at } = await holding(page);
      await touch.move(1, { x: at.x, y: at.y - 160 });
      await page.waitForTimeout(700);
      await shot(page, `oscuro-${mode === 'Electro' ? 'electro' : 'vibracion'}-pulsando`);
      await touch.up(1);
      w.messages.length = 0;
    }
  }
});
