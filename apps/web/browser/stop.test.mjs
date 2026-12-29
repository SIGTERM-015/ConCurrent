import { expect, it } from 'vitest';
import { PHONE, DESKTOP, w, open, shot, linked, until, last, holding, holds, centre, pick } from './harness.mjs';

it('has no stop button while everything goes well', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const { touch } = await holding(page);
  expect(await page.getByRole('button', { name: /parar/i }).count()).toBe(0);
  await touch.up(1);
  await until(() => last() === 'release');
  await page.waitForTimeout(300);
  expect(await page.getByRole('button', { name: /parar/i }).count()).toBe(0);
});

it('offers to stop again when the link and the stop both failed', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const { touch } = await holding(page);
  // The link stays down: once it is back, the server says that nothing is running and the warning goes.
  await page.context().setOffline(true);
  w.drop();
  await page.getByText('El aparato no ha confirmado la parada.').waitFor();
  await touch.up(1);
});

it('a stop that was not confirmed can be asked for again over an open list, which stays', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await pick(page, 'Electro');
  await page.getByRole('button', { name: /^Vibrar antes/ }).tap();
  const list = page.locator('.unfolded');
  await list.waitFor();
  w.push({ type: 'state', simulated: false, mode: null, requestedLevel: 0, acknowledgedLevel: 20, lastAckAt: Date.now(), stopUnconfirmed: true, busy: false, warning: false, way: null });
  await page.locator('.unfold').getByRole('button', { name: 'Parar otra vez' }).tap();
  await page.locator('.unfold').getByText('Parado.').waitFor();
  expect(await list.isVisible()).toBe(true);
});

it('says that a stop was not confirmed, also over a sheet, until one is', async () => {
  const { device } = w.seed();
  const page = await open();
  await linked(page);
  w.stopRefused = 'PiShock did not answer';
  w.push({ type: 'state', simulated: false, mode: null, requestedLevel: 0, acknowledgedLevel: 20, lastAckAt: Date.now(), stopUnconfirmed: true, busy: false, warning: false, way: null });
  const again = page.getByRole('button', { name: 'Parar otra vez' });
  await again.tap();
  await page.getByText('PiShock no responde.').waitFor();
  await shot(page, 'stop-unconfirmed-phone');
  const [hold, nav] = [await page.locator('.touches').boundingBox(), await page.locator('.nav').boundingBox()];
  expect(hold.y + hold.height).toBeLessThanOrEqual(nav.y);
  await page.locator('button.link').tap();
  await page.locator('dialog .stop-failed').waitFor();
  await shot(page, 'stop-unconfirmed-sheet-phone');
  w.stopRefused = null;
  await page.locator('dialog').getByRole('button', { name: 'Parar otra vez' }).tap();
  await page.locator('dialog').getByText('Parado.').waitFor();
  await page.locator('.stop-failed').first().waitFor({ state: 'detached' });
  expect(w.hits('POST', /stop$/).map((r) => r.path.split('/')[4])).toEqual([device.id, device.id]);
});

it('labels a simulated device on every page and offers to link it', async () => {
  const { device } = w.seed({ linked: false });
  const page = await open();
  await page.locator('.link', { hasText: 'Simulador' }).waitFor();
  await shot(page, 'simulator-phone');
  const [hold, nav] = [await page.locator('.touches').boundingBox(), await page.locator('.nav').boundingBox()];
  expect(hold.y + hold.height).toBeLessThan(nav.y);
  for (const p of ['Acceso', 'Aparatos', 'Control']) {
    await page.locator('.nav button', { hasText: p }).tap();
    await page.locator('.strip', { hasText: 'Simulador.' }).waitFor();
  }
  await page.locator('.strip button').tap();
  await page.getByRole('heading', { name: 'Añadir', level: 1 }).waitFor();
  expect(new URL(page.url()).hash).toBe(`#/devices/${device.id}/connection/add`);
  await page.getByRole('link', { name: 'Wi-Fi' }).tap();
  await page.getByLabel('Usuario').waitFor();
});

it('asks before unlinking, and again when the device did not confirm its stop', async () => {
  const { device } = w.seed();
  w.stopRefused = 'PiShock did not answer';
  const page = await open(DESKTOP, { path: `/#/devices/${device.id}/connection` });
  await page.getByRole('button', { name: 'Quitar Wi-Fi' }).click();
  await page.getByText('Se para y pasa al simulador.').waitFor();
  expect(w.hits('DELETE', /link$/)).toHaveLength(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Quitar', exact: true }).click();
  await page.getByText('Apágalo o quítatelo antes de seguir.').waitFor();
  await shot(page, 'unlink-unconfirmed-desktop');
  await page.getByRole('button', { name: 'Seguir de todas formas' }).click();
  await page.locator('.strip', { hasText: 'Simulador.' }).waitFor();
  expect(w.hits('DELETE', /link$/).map((r) => r.url.split('?')[1])).toEqual([undefined, 'force=true']);
});

for (const [width, height] of [[390, 844], [390, 664], [360, 640], [320, 568]])
  it(`keeps the whole control above the navigation, also with the simulator strip (${width}x${height})`, async () => {
    w.seed({ linked: false });
    const page = await open({ ...PHONE, viewport: { width, height } });
    await page.locator('.strip', { hasText: 'Simulador.' }).waitFor();
    const [hold, nav, print] = await Promise.all(['.touches', '.nav', '.touch'].map((s) => page.locator(s).boundingBox()));
    await shot(page, `simulator-${width}x${height}`);
    expect(hold.y + hold.height).toBeLessThanOrEqual(nav.y);
    expect(print.height).toBeGreaterThan(130);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

it('what goes on by itself stops when a sheet covers the print or another screen opens, and so does a finger', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Ritmo' }).tap();
  const [account, light] = [page.getByRole('button', { name: 'Tu cuenta' }), page.locator('button.link')];
  const close = page.getByRole('button', { name: 'Cerrar', exact: true });
  for (const [opens, back] of [[account, page.getByRole('link', { name: 'Control' })], [light, close]]) {
    const before = holds().length;
    await page.locator('.touch').tap();
    await until(() => holds().length > before + 1);
    await opens.tap();
    await back.waitFor();
    await until(() => last() === 'release');
    const sent = w.messages.length;
    await page.waitForTimeout(700);
    expect(w.messages.slice(sent).filter(({ type }) => type === 'hold')).toEqual([]);
    await back.tap();
    await linked(page);
  }
  await page.getByRole('button', { name: 'Deslizar' }).tap();
  const { touch } = await holding(page);
  await touch.down(2, await centre(light));
  await touch.up(2);
  await until(() => last() === 'release');
  await touch.up(1);
});

it('says that a device did not confirm its stop also after another one was chosen, until it does', async () => {
  const { device } = w.seed();
  w.devices.push({ ...device, id: 'b', name: 'Banda' });
  w.connections[0].deviceIds.push('b');
  const page = await open();
  await linked(page);
  const choose = async (name) => {
    await page.locator('.name button').tap();
    await page.getByRole('dialog').getByRole('button', { name, exact: true }).tap();
    await page.locator('.name', { hasText: name }).waitFor();
  };
  // Without anything to say, the one before leaves nothing open.
  await choose('Banda');
  await until(() => [...w.sockets].map((s) => s.device).join() === 'b');
  await choose('Collar');
  await until(() => [...w.sockets].map((s) => s.device).join() === device.id);

  w.stopRefused = 'server error';
  await fetch(`${w.origin}/api/v1/devices/${device.id}/stop`, { method: 'POST', headers: { authorization: `Bearer ${w.token('ada')}` } });
  await page.locator('.stop-failed').waitFor();
  await choose('Banda');
  await page.getByText('Collar no ha confirmado la parada.').waitFor();
  await shot(page, 'stop-unconfirmed-other-phone');
  w.stopRefused = null;
  await page.getByRole('button', { name: 'Parar otra vez' }).tap();
  await page.getByText('Parado.', { exact: true }).waitFor();
  await page.locator('.stop-failed').waitFor({ state: 'detached' });
  expect(w.hits('POST', /stop$/).at(-1).path).toContain(device.id);
  await until(() => [...w.sockets].map((s) => s.device).join() === 'b');
});
