import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, shot, until } from './harness.mjs';

const MINUTE = 60_000;
const use = (id, minutesAgo, more) => ({ id, at: new Date(Date.now() - minutesAgo * MINUTE).toISOString(), who: 'member', name: 'Vera', app: null, mode: 'vibrate', intensity: 40, durationMs: 1500, ...more });

it('shows the owner who used the device, with what, how strong and for how long', async () => {
  w.seed();
  w.uses = [
    use(6, 0, { mode: 'shock', intensity: 30, durationMs: null }),
    use(5, 0, { who: 'owner', name: 'Ada', mode: 'sound', intensity: 100, durationMs: 75_000 }),
    use(4, 0, { name: 'Leo', app: 'Juegos de Leo' }),
    use(3, 0, { who: 'guest', name: null }),
    use(2, 0, { who: 'key', name: 'Mi bot' }),
    use(1, 24 * 60, { name: null }),
  ];
  const page = await open(PHONE, { path: '/#/acceso' });
  const row = page.getByRole('button', { name: /^Historial/ });
  await row.getByText('Vera · Electro 30 %').waitFor();
  await shot(page, 'historial-fila-phone');
  await row.tap();
  const sheet = page.getByRole('dialog', { name: 'Historial' });
  await sheet.getByText('Ayer').waitFor();
  expect(await sheet.locator('h3').allInnerTexts()).toEqual(['Hoy', 'Ayer']);
  const texts = await sheet.locator('li .text').allInnerTexts();
  expect(texts.map((text) => text.replace(/\s*\n\s*/g, ' | ').replaceAll('\u00a0', ' '))).toEqual([
    'Vera | Electro 30 %',
    'Tú | Sonido 100 % · 1 min 15 s',
    'Leo con Juegos de Leo | Vibración 40 % · 1,5 s',
    'Enlace público | Vibración 40 % · 1,5 s',
    'Mi bot | Vibración 40 % · 1,5 s',
    'Sin nombre | Vibración 40 % · 1,5 s',
  ]);
  await shot(page, 'historial-phone');
});

it('reads on from where it was, and starts anew when it is opened again', async () => {
  w.seed();
  w.historyPage = 3;
  w.uses = [5, 4, 3, 2, 1].map((id) => use(id, 0, { intensity: id }));
  const page = await open(DESKTOP, { path: '/#/acceso' });
  const row = page.getByRole('button', { name: /^Historial/ });
  await row.click();
  const items = page.getByRole('dialog').locator('li');
  await expect.poll(() => items.count()).toBe(3);
  await page.getByRole('button', { name: 'Ver más' }).click();
  await expect.poll(() => items.count()).toBe(5);
  expect(await page.getByRole('button', { name: 'Ver más' }).count()).toBe(0);
  await shot(page, 'historial-desktop');
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  w.uses.unshift(use(6, 0, { name: 'Leo' }));
  await row.click();
  await expect.poll(() => items.first().innerText()).toContain('Leo');
  expect(await items.count()).toBe(3);
});

it('says so when nobody has used it, and when it does not load', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/acceso' });
  const row = page.getByRole('button', { name: /^Historial/ });
  await row.getByText('Quién lo ha usado y cuándo.').waitFor();
  await row.tap();
  await page.getByText('Nadie lo ha usado todavía.').waitFor();
  await page.getByRole('button', { name: 'Cerrar', exact: true }).tap();
  await page.context().route('**/history', (r) => r.fulfill({ status: 500, json: { error: 'internal_error' } }));
  await row.tap();
  await page.getByRole('dialog').getByRole('alert').waitFor();
});

it('is not there for whoever the device is shared with', async () => {
  const { space, device } = w.seed();
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 40, maxDuration: 5, cooldown: 0, games: false, webhooks: false } } });
  w.uses = [use(1, 0)];
  const page = await open(PHONE, { user: 'vera', path: '/#/acceso' });
  await page.getByRole('heading', { name: 'Acceso', level: 1 }).waitFor();
  await until(() => w.hits('GET', /\/integrations$/).length > 0);
  expect(await page.getByText('Historial').count()).toBe(0);
  expect(w.hits('GET', /\/history$/)).toEqual([]);
});

it('works in the demo, with what is sent there', async () => {
  const page = await open(PHONE, { path: '/?demo' });
  await page.locator('.nav button', { hasText: 'Control' }).waitFor();
  // The demo opens on the device of someone else.
  await page.evaluate(() => localStorage.setItem('concurrent-aparatos', '["collar-tuyo"]'));
  await page.reload();
  await page.locator('.link', { hasText: 'Simulador' }).waitFor();
  const box = await page.locator('.touch').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.up();
  await page.locator('.nav button', { hasText: 'Acceso' }).tap();
  const row = page.getByRole('button', { name: /^Historial/ });
  await row.getByText(/^Tú · Vibración/).waitFor();
  await row.tap();
  expect(await page.getByRole('dialog').locator('li strong').allInnerTexts()).toEqual(['Tú', 'Vera', 'Vera', 'Tú']);
  await shot(page, 'historial-demo-phone');
});
