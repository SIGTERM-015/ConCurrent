import { expect, it } from 'vitest';
import { PHONE, w, open, linked, centre } from './harness.mjs';

const GRANT = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 55, maxDuration: 12, cooldown: 0, games: false, webhooks: false };

it('shows a section at once when it is opened again, and then what changed meanwhile', async () => {
  const { space, device } = w.seed();
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: GRANT } });
  const page = await open(PHONE);
  await linked(page);
  const go = (name) => page.locator('.nav button', { hasText: name }).tap();
  await go('Acceso');
  await page.getByText('Vibración, hasta 55 %').waitFor();
  await go('Aparatos');
  await page.getByText('Cuentas conectadas').waitFor();

  let answer;
  const answered = new Promise((resolve) => (answer = resolve));
  await page.context().route(/\/(members|connections)$/, async (route) => (await answered, route.continue()));
  w.members.find((m) => m.userId === 'vera').name = 'Verónica';
  await go('Acceso');
  await page.getByText('Vibración, hasta 55 %').waitFor({ timeout: 500 });
  expect(await page.getByText('Cargando…').count()).toBe(0);
  // What it shows may be old, so it cannot be opened or changed yet.
  const vera = await centre(page.getByText('Vibración, hasta 55 %'));
  await page.touchscreen.tap(vera.x, vera.y);
  await page.waitForTimeout(200);
  expect(await page.locator('dialog').count()).toBe(0);
  await go('Aparatos');
  await page.getByText('Cuentas conectadas').waitFor({ timeout: 500 });
  await go('Acceso');
  answer();
  await page.getByRole('button', { name: /^Verónica/ }).tap();
  await page.getByRole('button', { name: 'Quitar acceso' }).waitFor();
});

it('selects none of its own words, but does select a code to copy', async () => {
  w.seed();
  w.nightly = true;
  const page = await open(PHONE, { path: '/#/acceso' });
  await page.getByText('Nadie todavía').waitFor();
  const selected = async (locator) => {
    await locator.click({ clickCount: 3 });
    return page.evaluate(() => getSelection().toString().trim());
  };
  for (const words of [page.locator('.brand span'), page.locator('.brand small'), page.locator('h1'), page.getByText('Nadie todavía')])
    expect(await selected(words)).toBe('');
  await page.getByRole('button', { name: '+ Invitar' }).tap();
  await page.getByRole('button', { name: 'Enlace público' }).tap();
  await page.getByRole('button', { name: 'Crear enlace' }).tap();
  expect(await selected(page.locator('.code'))).toBe([...w.invitations.keys()][0]);
});
