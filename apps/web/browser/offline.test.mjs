import { expect, it } from 'vitest';
import { DESKTOP, HUB_VIEW, PHONE, w, open, hubApp, shot, linked, until, fingers, centre, sending, stamp, spare } from './harness.mjs';

const orders = (page) => page.evaluate(() => window.__said.filter((m) => m.order).map((m) => m.order));
/** The panel, and every address it asks for that is not a file of the page itself. */
const offline = async (options = PHONE, devices) => {
  const page = await open(options, { user: null, init: hubApp(devices) });
  const asked = [];
  page.on('request', (r) => /^(data|blob):/.test(r.url()) || new RegExp(`^${w.origin}/($|assets/|icon|manifest)`).test(r.url()) || asked.push(r.url()));
  page.on('websocket', (socket) => asked.push(socket.url()));
  await page.reload();
  await linked(page);
  return { page, asked };
};

for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP], ['dark', { ...PHONE, colorScheme: 'dark' }], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`is only the control, and holds the hub (${size})`, async () => {
    const { page, asked } = await offline(options);
    expect(await page.locator('.strip').innerText()).toBe('Modo offline');
    expect(await page.locator('.nav button').allInnerTexts()).toEqual(['Control']);
    expect(await page.locator('.touches button').allInnerTexts()).toEqual(['Deslizar', 'Anillos', 'Toque', 'Azar', 'Ritmo', 'Juegos']);
    const out = await spare(page);
    // On a desktop the page scrolls a little under any strip.
    expect(out).toEqual([0, options.hasTouch ? 0 : expect.any(Number)]);
    await shot(page, `offline-${size}`);
    const print = page.locator('.touch');
    const at = await centre(print);
    if (options.hasTouch) {
      const touch = await fingers(page);
      await touch.down(1, at);
      await sending(page);
      await page.waitForTimeout(1000);
      await touch.up(1);
    } else {
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await sending(page);
      await page.waitForTimeout(1000);
      await page.mouse.up();
    }
    await until(async () => (await orders(page)).at(-1).type === 'stop');
    const pulses = (await orders(page)).slice(0, -1);
    expect(pulses.length).toBeGreaterThan(1);
    for (const pulse of pulses) expect(pulse).toMatchObject({ type: 'pulse', mode: 'vibrate', intensity: 20, ms: 1000 });
    expect(pulses[1].at - pulses[0].at).toBeGreaterThanOrEqual(790);
    await linked(page);
    expect(asked).toEqual([]);
    expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations().then((all) => all.length))).toBe(0);
  });

it('goes on without a network, which has nothing to do with the cable', async () => {
  const { page } = await offline();
  const touch = await fingers(page);
  await touch.down(1, await centre(page.locator('.touch')));
  await until(async () => (await orders(page)).length > 0);
  await page.context().setOffline(true);
  await page.waitForTimeout(1000);
  await sending(page);
  expect((await orders(page)).filter((o) => o.type === 'stop')).toEqual([]);
  await touch.up(1);
  await linked(page);
});

it('tells the app that it is taken off, and nothing can be sent until it is put on', async () => {
  const { page } = await offline();
  await page.locator('button.link').click();
  await page.waitForTimeout(150);
  await shot(page, 'offline-worn-phone');
  expect(await page.getByRole('button', { name: /otificación/ }).count()).toBe(0);
  await page.getByRole('button', { name: /^Me lo quito/ }).click();
  await stamp(page, 'Quitado');
  await page.getByRole('button', { name: 'Me lo pongo' }).click();
  await linked(page);
  expect(await page.evaluate(() => window.__said.filter((m) => m.change).map(({ device, change }) => ({ device, change })))).toEqual([
    { device: 'd1', change: { worn: false } },
    { device: 'd1', change: { worn: true } },
  ]);
});

it('without the hub it shows as off and cannot be held, and it comes back by itself', async () => {
  const { page } = await offline();
  await page.evaluate(() => window.__online(false));
  await stamp(page, 'Apagado');
  await shot(page, 'offline-without-hub-phone');
  expect(await page.getByRole('button', { name: 'Comprobar otra vez' }).count()).toBe(0);
  expect(await page.locator('.touch').getAttribute('aria-disabled')).toBe('true');
  const { x, y } = await centre(page.locator('.touch'));
  await page.touchscreen.tap(x, y);
  await page.locator('.touch').press('Space');
  await page.waitForTimeout(200);
  expect(await orders(page)).toEqual([]);
  await page.evaluate(() => window.__online(true));
  await linked(page);
  await page.getByRole('button', { name: 'Toque', exact: true }).tap();
  await page.locator('.touch').tap();
  await until(async () => (await orders(page)).length > 0);
});

it('says when the hub did not confirm a stop', async () => {
  const { page } = await offline();
  const touch = await fingers(page);
  await touch.down(1, await centre(page.locator('.touch')));
  await until(async () => (await orders(page)).length > 0);
  await page.evaluate(() => (window.__takes = false));
  await touch.up(1);
  await page.getByText('El aparato no ha confirmado la parada.').waitFor();
  expect((await orders(page)).filter((o) => o.type === 'stop')).toHaveLength(3);
  await shot(page, 'offline-stop-phone');
  await page.evaluate(() => (window.__takes = true));
  await page.getByRole('button', { name: 'Parar otra vez' }).tap();
  await page.locator('.stop-failed').waitFor({ state: 'detached' });
});

it('several devices of the hub follow one print', async () => {
  const { page } = await offline(PHONE, [HUB_VIEW, { ...HUB_VIEW, id: 'd2', name: 'Banda', shocker: 421 }]);
  await page.locator('.name button').tap();
  await page.getByRole('button', { name: /^A la vez/ }).tap();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Listo' }).tap();
  await shot(page, 'offline-two-phone');
  const touch = await fingers(page);
  await touch.down(1, await centre(page.locator('.touch')));
  await until(async () => (await orders(page)).length >= 2);
  await touch.up(1);
  await until(async () => (await orders(page)).filter((o) => o.type === 'stop').length === 2);
  expect(await page.evaluate(() => [...new Set(window.__said.filter((m) => m.order).map((m) => m.device))].sort())).toEqual(['d1', 'd2']);
});

it('takes several devices of the hub off and on at once', async () => {
  const { page } = await offline(PHONE, [HUB_VIEW, { ...HUB_VIEW, id: 'd2', name: 'Banda', shocker: 421 }]);
  const light = page.locator('button.link');
  await light.tap();
  for (const name of ['Collar', 'Banda']) await page.getByRole('checkbox', { name }).uncheck();
  await page.getByRole('button', { name: 'Guardar' }).tap();
  await stamp(page, 'Quitado');
  await page.getByRole('button', { name: 'Varios' }).tap();
  for (const name of ['Collar', 'Banda']) await page.getByRole('checkbox', { name }).check();
  await page.getByRole('button', { name: 'Guardar' }).tap();
  await linked(page);
  expect(await page.evaluate(() => window.__said.filter((m) => m.change).map(({ device, change }) => [device, change.worn]))).toEqual([['d1', false], ['d2', false], ['d1', true], ['d2', true]]);
});

it('leaves only the look and the language in the account, and speaks English', async () => {
  const { page, asked } = await offline();
  await page.getByRole('button', { name: 'Ajustes' }).click();
  await page.waitForTimeout(150);
  await shot(page, 'offline-settings-phone');
  expect(await page.locator('main :is(h1, h2, strong)').allInnerTexts()).toEqual(['Ajustes', 'Tema', 'Colores', 'Idioma']);
  await page.getByRole('button', { name: 'Oscuro' }).click();
  await page.getByRole('button', { name: /^Daltonismo/ }).click();
  await page.getByRole('button', { name: 'English' }).click();
  await page.locator('.strip', { hasText: 'Offline mode' }).waitFor();
  await page.getByRole('link', { name: 'Control' }).click();
  await page.locator('.link', { hasText: 'Worn' }).waitFor();
  expect(await page.evaluate(() => ({ ...document.documentElement.dataset }))).toMatchObject({ theme: 'dark', vision: 'cvd' });
  await shot(page, 'offline-en-dark');
  expect(asked).toEqual([]);
});

// The way in, from the page of the server.
const wayIn = (page) => page.getByRole('link', { name: 'Modo offline' });
const intent = 'intent://offline#Intent;scheme=concurrent;package=app.concurrent.android.nightly;S.language=es;S.theme=auto;S.vision=normal;end';

it('is offered while the live link is lost, only on the phone that has the cable', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/?android=1&app=nightly&offline=1' });
  await linked(page);
  expect(new URL(page.url()).search).toBe('');
  expect(await wayIn(page).count()).toBe(0);
  const browser = await open();
  await linked(browser);
  await page.context().setOffline(true);
  await browser.context().setOffline(true);
  w.drop();
  await wayIn(page).waitFor();
  await shot(page, 'offline-way-in-phone');
  expect(await wayIn(page).getAttribute('href')).toBe(intent);
  await browser.getByText('Reconectando…').waitFor();
  expect(await wayIn(browser).count()).toBe(0);
  await page.context().setOffline(false);
  await linked(page);
  expect(await wayIn(page).count()).toBe(0);
});

it('is offered by a page that opened without a network', async () => {
  w.seed();
  const page = await open(PHONE, { block: 'allow' });
  await linked(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await until(() => page.evaluate(() => navigator.serviceWorker.controller !== null));
  await page.context().setOffline(true);
  await page.goto(w.origin + '/?android=1&app=nightly&offline=1');
  await page.getByRole('heading', { name: 'Sin conexión' }).waitFor();
  expect(await wayIn(page).getAttribute('href')).toBe(intent);
  await shot(page, 'offline-disconnected-phone');
  await page.context().setOffline(false);
  // The app opens the page again once its cable is off.
  await page.goto(w.origin + '/?android=1&app=nightly');
  await linked(page);
  expect(await page.evaluate(() => sessionStorage.getItem('concurrent-app-offline'))).toBe(null);
});
