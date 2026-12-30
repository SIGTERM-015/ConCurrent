import { expect, it } from 'vitest';
import { DESKTOP, PHONE, holding, linked, open, pick, shot, stamp, until, w, lent } from './harness.mjs';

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
    await page.getByRole('link', { name: /^Aspecto/ }).click();
    await page.getByRole('button', { name, exact: true }).click();
    await page.getByRole('button', { name: 'Control' }).click();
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

/** The inks of who confuses some colours, in light. */
const INDIGO = [30, 34, 84], ORANGE = [185, 48, 0];
const near = (one, other) => one.every((v, i) => Math.abs(v - other[i]) < 6);
it('keeps the colour vision from the first paint, and the print takes its inks', async () => {
  w.seed();
  const page = await open({ ...PHONE, colorScheme: 'light' });
  await linked(page);
  const vision = () => page.evaluate(() => document.documentElement.dataset.vision);
  expect(await vision()).toBe('normal');
  await page.getByRole('button', { name: 'Tu cuenta' }).click();
  await page.getByRole('link', { name: /^Accesibilidad/ }).click();
  const choices = page.getByRole('group', { name: 'Colores' }).getByRole('button');
  await expect.poll(async () => (await choices.allInnerTexts()).map((one) => one.split('\n').filter(Boolean))).toEqual([['Normales'], ['Daltonismo', 'Protanopía', 'Deuteranopía', 'Tritanopía'], ['Sin color', 'Acromatopsia']]);
  await page.waitForTimeout(150);
  await shot(page, 'vision-phone');
  await page.getByRole('button', { name: /^Daltonismo/ }).click();
  await page.getByRole('link', { name: 'Tu cuenta' }).click();
  await page.getByRole('link', { name: 'Accesibilidad Daltonismo' }).waitFor();
  await page.getByRole('button', { name: 'Control' }).click();
  /** The mean colour of the ink of the big print. */
  const inked = () =>
    page.locator('.touch canvas').evaluate((c) => {
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      const sum = [0, 0, 0];
      let n = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 40) sum.forEach((_, j) => (sum[j] += data[i + j])), n++;
      return sum.map((v) => Math.round(v / n));
    });
  await until(async () => near(await inked(), INDIGO));
  await pick(page, 'Electro');
  await until(async () => near(await inked(), ORANGE));
  const { touch } = await holding(page);
  await page.waitForTimeout(300);
  expect(near(await inked(), ORANGE)).toBe(true);
  await touch.up(1);
  await page.route('**/assets/*.js', (route) => route.abort());
  await page.reload();
  expect(await vision()).toBe('cvd');
  await page.unroute('**/assets/*.js');
  await page.reload();
  await linked(page);
  expect(await vision()).toBe('cvd');
});

it('shows a green light, or a red stamp on the print and no light without a connection', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const light = () => page.locator('.link .dot').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await light()).toBe('rgb(76, 127, 58)');
  await page.context().setOffline(true);
  w.drop();
  await stamp(page, 'Sin conexión');
  expect(await page.locator('.stamp').evaluate((el) => getComputedStyle(el).color)).toBe('rgb(143, 16, 73)');
  expect(await page.locator('.link').count()).toBe(0);
  await shot(page, 'without-link-phone');
  await page.context().setOffline(false);
  await linked(page);
});

it('looks right in the dark', async () => {
  const { space, device } = w.seed();
  device.name = 'Sigkill';
  w.lend(space, 'vera', { [device.id]: lent({ sound: true, maxDuration: 5, games: true }) });
  for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP]]) {
    const page = await open({ ...options, colorScheme: 'dark' });
    await linked(page);
    await shot(page, `dark-control-${size}`);
    // The tail of a "g" stays inside the box of the name.
    expect(await page.locator('.name').evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return getComputedStyle(el).overflow === 'visible' || el.clientHeight >= range.getBoundingClientRect().height - 1;
    })).toBe(true);
    await page.getByRole('button', { name: 'Tu cuenta' }).click();
    await page.locator('main').getByText('ada@example.test').waitFor();
    await shot(page, `dark-account-${size}`);
    await page.getByRole('button', { name: 'Control' }).click();
    await page.getByRole('button', { name: 'Juegos' }).click();
    await shot(page, `dark-games-${size}`);
    await page.getByRole('button', { name: 'Deslizar' }).click();
    for (const [name, file] of [['Acceso', 'access'], ['Aparatos', 'devices']]) {
      await page.getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(150);
      await shot(page, `dark-${file}-${size}`);
    }
    await page.locator('.side .row').first().click();
    await page.getByRole('heading', { name: 'Sigkill', level: 1 }).waitFor();
    await shot(page, `dark-device-${size}`);
    if (size === 'desktop') continue;
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    for (const mode of ['Vibración', 'Electro']) {
      if (mode === 'Electro') await pick(page, mode);
      const { touch, at } = await holding(page);
      await touch.move(1, { x: at.x, y: at.y - 160 });
      await page.waitForTimeout(700);
      await shot(page, `dark-${mode === 'Electro' ? 'shock-mode' : 'vibration'}-pressed`);
      await touch.up(1);
      w.messages.length = 0;
    }
  }
});
