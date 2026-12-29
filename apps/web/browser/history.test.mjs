import { expect, it } from 'vitest';
import { DESKTOP, PHONE, holding, hubApp, last, linked, w, open, shot, until, lent } from './harness.mjs';

const MINUTE = 60_000;
const AT = '/#/control/history';
const icon = (page) => page.getByRole('link', { name: 'Historial', exact: true });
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
  const page = await open();
  await linked(page);
  const box = await icon(page).boundingBox();
  expect([box.width, box.height]).toEqual([44, 44]);
  await icon(page).tap();
  await page.getByRole('heading', { name: 'Historial', level: 1 }).waitFor();
  expect([new URL(page.url()).hash, await page.title()]).toEqual(['#/control/history', 'Historial · ConCurrent']);
  await page.getByText('Ayer').waitFor();
  expect(await page.locator('main h2').allInnerTexts()).toEqual(['Hoy', 'Ayer']);
  const texts = await page.locator('main li .text').allInnerTexts();
  expect(texts.map((text) => text.replace(/\s*\n\s*/g, ' | ').replaceAll('\u00a0', ' '))).toEqual([
    'Vera | Electro 30 %',
    'Tú | Sonido 100 % · 1 min 15 s',
    'Leo con Juegos de Leo | Vibración 40 % · 1,5 s',
    'Enlace público | Vibración 40 % · 1,5 s',
    'Mi bot | Vibración 40 % · 1,5 s',
    'Sin nombre | Vibración 40 % · 1,5 s',
  ]);
  await shot(page, 'history-phone');
  // A reload stays there, and the back button of the phone and the link of the page lead to Control.
  await page.reload();
  await page.getByText('Ayer').waitFor();
  await page.goBack();
  await linked(page);
  await icon(page).tap();
  await page.getByRole('link', { name: 'Control' }).tap();
  await linked(page);
});

it('reads on from where it was, and starts anew when it is opened again', async () => {
  w.seed();
  w.historyPage = 3;
  w.uses = [5, 4, 3, 2, 1].map((id) => use(id, 0, { intensity: id }));
  const page = await open(DESKTOP, { path: AT });
  const items = page.locator('main li');
  await expect.poll(() => items.count()).toBe(3);
  await page.getByRole('button', { name: 'Ver más' }).click();
  await expect.poll(() => items.count()).toBe(5);
  expect(await page.getByRole('button', { name: 'Ver más' }).count()).toBe(0);
  await shot(page, 'history-desktop');
  await page.getByRole('link', { name: 'Control' }).click();
  w.uses.unshift(use(6, 0, { name: 'Leo' }));
  await icon(page).click();
  await expect.poll(() => items.first().innerText()).toContain('Leo');
  expect(await items.count()).toBe(3);
});

it('says so when nobody has used it, and when it does not load', async () => {
  w.seed();
  const page = await open(PHONE, { path: AT });
  await page.getByText('Nadie lo ha usado todavía.').waitFor();
  await shot(page, 'history-empty-phone');
  const context = page.context();
  let answer;
  await context.route('**/history', (r) => (answer = () => r.fulfill({ status: 500, json: { error: 'internal_error' } })));
  await page.reload();
  await page.getByText('Cargando…').waitFor();
  await until(() => answer);
  await answer();
  await page.getByRole('alert').waitFor();
  await shot(page, 'history-error-phone');
  await context.unroute('**/history');
  await page.getByRole('button', { name: 'Reintentar' }).tap();
  await page.getByText('Nadie lo ha usado todavía.').waitFor();
});

it('keeps what was read when the next page does not load, and asks for that one again', async () => {
  w.seed();
  w.historyPage = 2;
  w.uses = [3, 2, 1].map((id) => use(id, 0, { intensity: id }));
  const page = await open(PHONE, { path: AT });
  const items = page.locator('main li');
  await expect.poll(() => items.count()).toBe(2);
  await page.context().route('**/history?*', (r) => r.fulfill({ status: 500, json: { error: 'internal_error' } }));
  await page.getByRole('button', { name: 'Ver más' }).tap();
  await page.getByRole('alert').waitFor();
  expect(await items.count()).toBe(2);
  await page.context().unroute('**/history?*');
  await page.getByRole('button', { name: 'Reintentar' }).tap();
  await expect.poll(() => items.count()).toBe(3);
});

it('is not there for whoever the device is shared with', async () => {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: lent({ maxDuration: 5 }) });
  w.uses = [use(1, 0)];
  // Its address shows the screen above it.
  const page = await open(PHONE, { user: 'vera', path: AT });
  await linked(page);
  expect(await icon(page).count()).toBe(0);
  await page.goto(w.origin + '/#/access');
  await page.getByRole('heading', { name: 'Acceso', level: 1 }).waitFor();
  await until(() => w.hits('GET', /\/integrations$/).length > 0);
  expect(await page.getByText('Historial').count()).toBe(0);
  expect(w.hits('GET', /\/history$/)).toEqual([]);
});

it('is not in the offline panel', async () => {
  const page = await open(PHONE, { user: null, init: hubApp(), path: AT });
  await linked(page);
  expect(await page.getByText('Historial').or(icon(page)).count()).toBe(0);
});

it('going to it ends a hold, and so do the sheet of the name and the back button of the phone', async () => {
  const { device } = w.seed();
  w.devices.push({ ...device, id: 'cuff', name: 'Banda' });
  const page = await open(PHONE, { path: '/#/devices' });
  await page.locator('.nav button', { hasText: 'Control' }).tap();
  await linked(page);
  const quiet = async () => {
    await until(() => last() === 'release');
    const count = w.messages.filter((m) => m.type === 'hold').length;
    await page.waitForTimeout(900);
    expect(w.messages.filter((m) => m.type === 'hold')).toHaveLength(count);
  };
  // With a finger on the print, and another one on the name or on the icon.
  for (const other of ['.name button', '.to-history']) {
    w.messages.length = 0;
    const { touch } = await holding(page);
    await page.locator(other).evaluate((el) => el.click());
    await quiet();
    await touch.up(1);
    if (other === '.name button') await page.getByRole('button', { name: 'Cerrar', exact: true }).tap();
    else await page.goBack();
    await linked(page);
  }
  // A rhythm goes on by itself, so only this can end it.
  await page.getByRole('button', { name: 'Ritmo', exact: true }).tap();
  for (const leave of [() => page.locator('.name button').tap(), () => page.locator('.to-history').tap(), () => page.goBack()]) {
    w.messages.length = 0;
    await page.locator('.touch').tap();
    await until(() => w.messages.some((m) => m.type === 'hold'));
    await leave();
    await quiet();
    if (await page.locator('dialog').count()) await page.getByRole('button', { name: 'Cerrar', exact: true }).tap();
    else if (page.url().endsWith('history')) await page.goBack();
  }
  expect(new URL(page.url()).hash).toBe('#/devices');
});

it('works in the demo, with what is sent there', async () => {
  const page = await open(PHONE, { path: '/?demo' });
  await page.locator('.nav button', { hasText: 'Control' }).waitFor();
  // The demo opens on the device of someone else.
  await page.evaluate(() => localStorage.setItem('concurrent-devices', '["collar-yours"]'));
  await page.reload();
  await page.locator('.link', { hasText: 'Simulador' }).waitFor();
  const box = await page.locator('.touch').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.up();
  await icon(page).tap();
  await expect.poll(() => page.locator('main li strong').allInnerTexts()).toEqual(['Tú', 'Vera', 'Vera', 'Tú']);
  await shot(page, 'history-demo-phone');
});
