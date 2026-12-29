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
