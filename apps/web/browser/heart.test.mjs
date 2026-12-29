import { expect, it } from 'vitest';
import { DESKTOP, w, open, shot, linked, until, holding, holds, last } from './harness.mjs';

/** A band under the control of the test, with the standard Heart Rate service. */
function fakeBand() {
  const measurement = Object.assign(new EventTarget(), { startNotifications: async () => {} });
  const device = Object.assign(new EventTarget(), {
    id: window.__bandId ?? 'band-1',
    name: 'Mi Band',
    gatt: {
      connect: async () => {
        if (window.__away) throw new Error('out of range');
        await window.__slow;
        return { getPrimaryService: async () => ({ getCharacteristic: async () => measurement }) };
      },
      disconnect() {},
    },
  });
  window.__beat = (bpm) => {
    measurement.value = new DataView(new Uint8Array([0, bpm]).buffer);
    measurement.dispatchEvent(new Event('characteristicvaluechanged'));
  };
  window.__drop = () => device.dispatchEvent(new Event('gattserverdisconnected'));
  Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => ((window.__asked = (window.__asked ?? 0) + 1), device), ...(window.__keeps && { getDevices: async () => [device] }) }, configurable: true });
}
async function wearing() {
  w.seed();
  const page = await open(undefined, { init: fakeBand });
  await linked(page);
  await page.getByRole('button', { name: 'Corazón' }).tap();
  await shot(page, 'heart-without-band-phone');
  await page.getByRole('button', { name: 'Conectar pulsera' }).tap();
  await page.getByRole('group', { name: 'Qué hace el pulso' }).waitFor();
  return { page, beat: (bpm) => page.evaluate((b) => window.__beat(b), bpm) };
}

it('sends the level only while the pulse is past the limit, and rests when readings end', async () => {
  const { page, beat } = await wearing();
  await beat(90);
  await page.getByRole('button', { name: 'Por encima' }).tap();
  await page.getByText('90 pulsaciones', { exact: true }).waitFor();
  await shot(page, 'heart-above-phone');
  await page.locator('.touch').tap();
  await until(() => holds().length > 1);
  expect(holds().every((m) => m.level === 0)).toBe(true);
  await beat(130);
  await until(() => holds().at(-1).level === 40);
  await shot(page, 'heart-running-phone');
  await beat(100);
  await until(() => holds().at(-1).level === 0);
  await beat(150);
  await until(() => holds().at(-1).level === 40);
  // Five seconds without a reading.
  await expect.poll(() => holds().at(-1).level, { timeout: 8000 }).toBe(0);
  await page.locator('.touch').tap();
  await until(() => last() === 'release');
});

it('beats with the heart, and comes back when the band does', async () => {
  const { page, beat } = await wearing();
  await beat(120);
  await page.getByText('120 pulsaciones', { exact: true }).waitFor();
  await shot(page, 'heart-beats-phone');
  await page.locator('.touch').tap();
  await until(() => new Set(holds().map((m) => m.level)).size === 2);
  expect(new Set(holds().map((m) => m.level))).toEqual(new Set([40, 0]));
  await page.evaluate(() => window.__drop());
  await page.getByText('Pulsera desconectada').waitFor();
  await until(() => holds().slice(-3).every((m) => m.level === 0));
  await page.waitForTimeout(700);
  await beat(120);
  await until(() => holds().at(-1).level === 40);
  await page.locator('.touch').tap();
  await until(() => last() === 'release');
});

it('says when the band cannot be read, and hides the option without Bluetooth', async () => {
  w.seed();
  const page = await open(undefined, { init: fakeBand });
  await linked(page);
  await page.evaluate(() => (window.__away = true));
  await page.getByRole('button', { name: 'Corazón' }).tap();
  await page.getByRole('button', { name: 'Conectar pulsera' }).tap();
  await page.getByText('No se puede leer el pulso de Mi Band.').waitFor();
  await page.locator('.touch').tap();
  expect(holds()).toEqual([]);
  const other = await open(undefined, { init: () => delete Navigator.prototype.bluetooth });
  await linked(other);
  await other.getByRole('button', { name: 'Ritmo', exact: true }).waitFor();
  expect(await other.getByRole('button', { name: 'Corazón' }).count()).toBe(0);
});

it('fits every way of touching on a narrow phone', async () => {
  w.seed();
  const page = await open({ viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }, { init: fakeBand });
  await linked(page);
  await page.getByRole('button', { name: 'Corazón' }).tap();
  await shot(page, 'heart-320');
  const ends = await page.locator('.touches button').evaluateAll((all) => all.map((b) => ((r) => (r.selectNodeContents(b), r.getBoundingClientRect()))(document.createRange())).map((r) => [r.left, r.right]));
  expect(ends).toHaveLength(7);
  ends.reduce((right, [left, end]) => (expect(left).toBeGreaterThan(right), end), 0);
  expect(ends.at(-1)[1]).toBeLessThan(320);
});

const heading = (page, name) => page.getByRole('heading', { name, level: 1, exact: true }).waitFor();
const link = (page, name) => page.getByRole('link', { name, exact: true });
/** From Add, up to the list. */
async function addBand(page) {
  await page.goto(w.origin + '/#/devices/add');
  await link(page, 'Pulsera').click();
  await heading(page, 'Aparatos');
}

for (const [size, options] of [['phone', undefined], ['dark', { ...DESKTOP, colorScheme: 'dark' }]])
  it(`a band is added once, stays in this browser, and says that it is connected only when it is (${size})`, async () => {
    w.seed();
    const page = await open(options, { init: fakeBand });
    await addBand(page);
    await link(page, 'Pulsera Mi Band · Bluetooth · Conectada').waitFor();
    await shot(page, `band-list-${size}`);
    // Another visit. The browser gives no band without asking, and calls it something else.
    await page.context().addInitScript(() => (window.__bandId = 'band-2'));
    await page.context().addInitScript(fakeBand);
    await page.reload();
    await link(page, 'Pulsera Mi Band · Bluetooth').click();
    await heading(page, 'Mi Band');
    await page.getByText('Sin conectar').waitFor();
    await shot(page, `band-${size}`);
    await page.getByRole('button', { name: 'Conectar' }).click();
    await page.getByText('Conectada', { exact: true }).waitFor();
    await page.evaluate(() => ((window.__away = true), window.__drop()));
    await page.getByText('Conectada', { exact: true }).waitFor({ state: 'detached' });
    await link(page, 'Aparatos').click();
    await heading(page, 'Aparatos');
    // Still one, under its own address.
    expect(await page.getByRole('link', { name: /^Pulsera/ }).allInnerTexts()).toHaveLength(1);
    await page.getByRole('link', { name: /^Pulsera/ }).click();
    await page.getByRole('button', { name: 'Eliminar' }).click();
    await heading(page, 'Aparatos');
    expect(await page.getByText('Bluetooth').count()).toBe(0);
    await page.reload();
    await link(page, 'Collar Wi-Fi').waitFor();
    expect(await page.getByText('Bluetooth').count()).toBe(0);
    expect(w.devices).toHaveLength(1);
  });

it('connects by itself on another visit where the browser keeps the permission', async () => {
  w.seed();
  const page = await open(undefined, { init: `window.__keeps = true; (${fakeBand})()` });
  await addBand(page);
  await page.reload();
  await link(page, 'Pulsera Mi Band · Bluetooth · Conectada').waitFor();
  expect(await page.evaluate(() => window.__asked ?? 0)).toBe(0);
  await page.goto(w.origin + '/#/');
  await linked(page);
  await page.getByRole('button', { name: 'Corazón' }).tap();
  await page.getByRole('group', { name: 'Qué hace el pulso' }).waitFor();
});

it('is not added when it does not answer, and is not offered without Bluetooth', async () => {
  w.seed();
  const page = await open(undefined, { init: fakeBand, path: '/#/devices/add' });
  await page.evaluate(() => (window.__away = true));
  await link(page, 'Pulsera').click();
  await page.getByRole('alert').getByText('No se puede leer el pulso de Mi Band.').waitFor();
  await shot(page, 'band-far-phone');
  await link(page, 'Añadir').click();
  await link(page, 'Aparatos').click();
  await link(page, 'Collar Wi-Fi').waitFor();
  expect(await page.getByText('Bluetooth').count()).toBe(0);
  const other = await open(undefined, { init: () => delete Navigator.prototype.bluetooth, path: '/#/devices/add' });
  await link(other, 'Invitación').waitFor();
  expect(await link(other, 'Pulsera').count()).toBe(0);
});

it('a band that connects late is added, and leaves whoever went to Control there', async () => {
  w.seed();
  const page = await open(undefined, { init: fakeBand });
  await linked(page);
  await page.evaluate(() => void (window.__slow = new Promise((resolve) => (window.__near = resolve))));
  await page.goto(w.origin + '/#/devices/add');
  await link(page, 'Pulsera').click();
  await page.getByText('Buscando la pulsera').waitFor();
  await page.goto(w.origin + '/#/');
  await linked(page);
  const { touch } = await holding(page);
  await page.evaluate(() => window.__near());
  await until(() => page.evaluate(() => !!localStorage.getItem('concurrent-bands')));
  await page.waitForTimeout(400);
  expect([new URL(page.url()).hash, last()]).toEqual(['#/', 'hold']);
  await touch.up(1);
});

it('a tap does not wait for a band that was left at home', async () => {
  w.seed();
  // The browser never hears it.
  const away = `window.__keeps = true; window.__away = !!localStorage.getItem('concurrent-bands'); (${fakeBand})(); navigator.bluetooth.getDevices().then(([band]) => (band.watchAdvertisements = () => new Promise(() => {})));`;
  const page = await open(undefined, { init: away });
  await addBand(page);
  await page.reload();
  await link(page, 'Pulsera Mi Band · Bluetooth').click();
  await page.getByText('Sin conectar').waitFor();
  // It is on now, and the tap goes at once although the page is still looking for it.
  await page.evaluate(() => (window.__away = false));
  await page.getByRole('button', { name: 'Conectar' }).click();
  await page.getByText('Conectada', { exact: true }).waitFor({ timeout: 1500 });
});
