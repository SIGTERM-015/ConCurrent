import { expect, it } from 'vitest';
import { DESKTOP, PHONE, holding, holds, line, linked, open, shot, stamp, until, w, lent, fits } from './harness.mjs';

const VERA = lent({ sound: true, maxDuration: 5, games: true });
const withVera = () => {
  const seeded = w.seed();
  w.lend(seeded.space, 'vera', { [seeded.device.id]: VERA });
  return seeded;
};
const tap = (page, name) => page.getByRole('button', { name }).click();
const patches = () => w.hits('PATCH', /^\/api\/v1\/devices\//).map((r) => r.body);

for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP], ['dark', { ...PHONE, colorScheme: 'dark' }], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`is taken off and put on again, for everyone (${size})`, async () => {
    withVera();
    const [ada, vera] = [await open(options), await open(options, { user: 'vera' })];
    await Promise.all([linked(ada), linked(vera)]);
    await ada.locator('button.link').click();
    await ada.waitForTimeout(150);
    await shot(ada, `worn-sheet-${size}`);
    await tap(ada, /^Me lo quito/);
    await Promise.all([stamp(ada, 'Quitado'), stamp(vera, 'Quitado')]);
    for (const page of [ada, vera]) {
      expect(await page.locator('.mode-pick, .mode, .touches, .dial, .link').count()).toBe(0);
      expect(await page.locator('.touch').getAttribute('aria-disabled')).toBe('true');
      await page.locator('.touch').click({ force: true });
      await fits(page);
    }
    expect(holds()).toEqual([]);
    expect(await vera.locator('button.link, .put-on').count()).toBe(0);
    // The one thing to do is as wide as the line that it is in.
    const [put, line] = await Promise.all(['.put-on', '.line'].map((one) => ada.locator(one).boundingBox()));
    expect(put.width).toBeCloseTo(line.width, 0);
    await shot(ada, `not-worn-${size}`);
    await shot(vera, `not-worn-guest-${size}`);
    await tap(ada, 'Me lo pongo');
    await Promise.all([linked(ada), linked(vera)]);
    expect(patches()).toEqual([{ worn: false }, { worn: true }]);
    expect(await vera.locator('.touches').count()).toBe(1);
  });

it('cuts what is being sent when it is taken off', async () => {
  withVera();
  const [ada, vera] = [await open(), await open(PHONE, { user: 'vera' })];
  await Promise.all([linked(ada), linked(vera)]);
  const { touch } = await holding(vera);
  await ada.locator('button.link').click();
  await tap(ada, /^Me lo quito/);
  await stamp(vera, 'Quitado');
  await until(() => [...w.outputs.values()].every((o) => o.requestedLevel === 0));
  await touch.up(1);
});

for (const [size, options] of [['phone', PHONE], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`pauses the others for ten minutes, and ten more (${size})`, async () => {
    withVera();
    const [ada, vera] = [await open(options), await open(options, { user: 'vera' })];
    await Promise.all([linked(ada), linked(vera)]);
    const before = Date.now();
    await ada.locator('button.link').click();
    await tap(ada, /^Pausar 10 min/);
    await Promise.all([ada.locator('.strip', { hasText: 'En pausa hasta las' }).waitFor(), stamp(vera, 'En pausa')]);
    const [first] = patches();
    expect(Date.parse(first.pausedUntil) - before).toBeGreaterThanOrEqual(600_000);
    expect(Date.parse(first.pausedUntil) - before).toBeLessThan(620_000);
    await line(vera, /^Hasta las/);
    await fits(ada);
    await shot(ada, `pause-${size}`);
    await shot(vera, `pause-guest-${size}`);
    await tap(ada, '+10 min');
    await until(() => patches().length === 2);
    expect(Date.parse(patches()[1].pausedUntil) - Date.parse(first.pausedUntil)).toBe(600_000);
    await ada.locator('button.link').click();
    await ada.getByRole('button', { name: /^10 min más/ }).waitFor();
    await ada.waitForTimeout(150);
    await shot(ada, `pause-sheet-${size}`);
    await ada.getByRole('button', { name: 'Cerrar' }).click();
    // The owner goes on meanwhile.
    const { touch } = await holding(ada);
    await touch.up(1);
    await ada.locator('.strip').getByRole('button', { name: 'Reanudar' }).click();
    await Promise.all([linked(ada), linked(vera)]);
  });

it('goes on by itself when the pause is over', async () => {
  const { device } = withVera();
  Object.assign(w.devices.find((d) => d.id === device.id), { paused: true, pausedUntil: new Date(Date.now() + 3500).toISOString() });
  const [ada, vera] = [await open(), await open(PHONE, { user: 'vera' })];
  await stamp(vera, 'En pausa');
  await Promise.all([linked(ada), linked(vera)]);
  await holding(vera);
});

const view = (page, visible) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, !visible);
/** What a locked phone does to the page: out of view, and nothing sent to it arrives. */
const lock = async (page) => {
  await view(page, false);
  await page.context().setOffline(true);
  for (const s of w.sockets) if (s.actor.id === 'vera') s.ws.terminate();
};
const unlock = async (page) => {
  await page.context().setOffline(false);
  await view(page, true);
};
/** Changed without a word to anyone, as if the message about it was lost. */
const silently = (device, change) => Object.assign(w.devices.find((d) => d.id === device.id), change);

for (const [what, name, says] of [['paused', /^Pausar 10 min/, 'En pausa'], ['taken off', /^Me lo quito/, 'Quitado']])
  it(`shows after unlocking the phone that it was ${what} meanwhile`, async () => {
    withVera();
    const [ada, vera] = [await open(), await open(PHONE, { user: 'vera' })];
    await Promise.all([linked(ada), linked(vera)]);
    await lock(vera);
    await ada.locator('button.link').click();
    await tap(ada, name);
    await ada.locator('.strip, .stamp', { hasText: says }).waitFor();
    await unlock(vera);
    await stamp(vera, says);
    await vera.locator('.touch').click({ force: true });
    expect(holds()).toEqual([]);
  });

it('shows a pause that came while there was no link, without leaving the page', async () => {
  const { device } = withVera();
  const vera = await open(PHONE, { user: 'vera' });
  await linked(vera);
  silently(device, { paused: true });
  w.drop();
  await stamp(vera, 'En pausa');
});

it('shows a missed pause as soon as the page is back in view, also when the link never dropped', async () => {
  const { device } = withVera();
  const vera = await open(PHONE, { user: 'vera' });
  await linked(vera);
  await view(vera, false);
  silently(device, { paused: true });
  await view(vera, true);
  await stamp(vera, 'En pausa');
});

it('shows a missed pause when a touch is refused for it', async () => {
  const { device } = withVera();
  const vera = await open(PHONE, { user: 'vera' });
  await linked(vera);
  silently(device, { paused: true });
  const { touch } = await holding(vera);
  await stamp(vera, 'En pausa');
  await touch.up(1);
});

it('keeps the newest answer when an older one arrives late', async () => {
  const { device } = withVera();
  const vera = await open(PHONE, { user: 'vera' });
  await linked(vera);
  let late;
  await vera.route('**/api/v1/devices', async (route) => {
    const response = await route.fetch();
    if (late) return route.fulfill({ response });
    late = () => route.fulfill({ response });
  });
  await view(vera, true);
  await until(() => late);
  silently(device, { paused: true });
  await view(vera, true);
  await stamp(vera, 'En pausa');
  await late();
  await vera.waitForTimeout(300);
  await stamp(vera, 'En pausa');
});

for (const [size, options] of [['phone', PHONE], ['desktop-dark', { ...DESKTOP, colorScheme: 'dark' }], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`takes several off and puts several on at once (${size})`, async () => {
    const { device } = withVera();
    for (const [id, name, worn] of [['cuff', 'Banda', true], ['anklet', 'Tobillera', false]]) w.devices.push({ ...device, id, name, worn });
    const ada = await open(options);
    await linked(ada);
    await ada.locator('button.link').click();
    const several = ada.getByRole('group', { name: 'Puestos' });
    const boxes = () => several.getByRole('checkbox').evaluateAll((all) => all.map((one) => one.checked));
    const save = ada.getByRole('button', { name: 'Guardar' });
    await expect.poll(boxes).toEqual([true, true, false]);
    expect(await save.isDisabled()).toBe(true);
    await several.getByRole('checkbox', { name: 'Collar' }).uncheck();
    await several.getByRole('checkbox', { name: 'Banda' }).uncheck();
    await several.getByRole('checkbox', { name: 'Tobillera' }).check();
    await ada.waitForTimeout(150);
    await shot(ada, `worn-several-${size}`);
    await save.click();
    await stamp(ada, 'Quitado');
    await ada.locator('dialog').waitFor({ state: 'detached' });
    const asked = () => w.hits('PATCH', /\/worn$/).map((r) => r.body);
    expect(asked()).toEqual([{ on: ['anklet'], off: [device.id, 'cuff'] }]);
    expect(w.devices.map((d) => d.worn)).toEqual([false, false, true]);
    // Not worn, one tap puts this one on, and the other button is there for the rest.
    await tap(ada, 'Varios');
    await several.getByRole('checkbox', { name: 'Collar' }).check();
    await several.getByRole('checkbox', { name: 'Banda' }).check();
    await save.click();
    await linked(ada);
    expect(asked()[1]).toEqual({ on: [device.id, 'cuff'], off: [] });
    await ada.locator('button.link').click();
    await tap(ada, /^Me lo quito/);
    await stamp(ada, 'Quitado');
    expect(patches()).toEqual([{ worn: false }]);
    await fits(ada);
  });

it('keeps the marks when several could not be changed, and says why', async () => {
  const { device } = withVera();
  w.devices.push({ ...device, id: 'cuff', name: 'Banda' });
  const ada = await open();
  await linked(ada);
  await ada.context().route('**/worn', (r) => r.fulfill({ status: 500, json: { error: 'internal_error' } }));
  await ada.locator('button.link').click();
  await ada.getByRole('checkbox', { name: 'Banda' }).uncheck();
  await tap(ada, 'Guardar');
  await ada.locator('dialog .toast', { hasText: 'Ha fallado el servidor.' }).waitFor();
  expect(await ada.getByRole('checkbox', { name: 'Banda' }).isChecked()).toBe(false);
  await ada.context().unroute('**/worn');
  await tap(ada, 'Guardar');
  await ada.locator('dialog').waitFor({ state: 'detached' });
  expect(w.devices.map((d) => d.worn)).toEqual([true, false]);
});

it('one that goes along and is not worn says so, and gets nothing', async () => {
  const { device } = withVera();
  w.devices.push({ ...device, id: 'cuff', name: 'Banda', worn: false });
  const ada = await open(PHONE, { init: `localStorage.setItem('concurrent-devices', '["${device.id}","cuff"]')` });
  await linked(ada);
  await ada.locator('.name', { hasText: 'Banda' }).waitFor();
  await line(ada, 'Banda: nadie lo lleva puesto.');
  const { touch } = await holding(ada);
  await ada.waitForTimeout(500);
  await touch.up(1);
  expect(new Set(holds().map((m) => m.device))).toEqual(new Set([device.id]));
});
