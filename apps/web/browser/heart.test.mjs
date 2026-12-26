import { expect, it } from 'vitest';
import { w, open, shot, linked, until, holds, last } from './harness.mjs';

/** A band under the control of the test, with the standard Heart Rate service. */
function fakeBand() {
  const measurement = Object.assign(new EventTarget(), { startNotifications: async () => {} });
  const device = Object.assign(new EventTarget(), {
    name: 'Mi Band',
    gatt: {
      connect: async () => {
        if (window.__away) throw new Error('out of range');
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
  Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => device }, configurable: true });
}
async function wearing() {
  w.seed();
  const page = await open(undefined, { init: fakeBand });
  await linked(page);
  await page.getByRole('button', { name: 'Corazón' }).tap();
  await shot(page, 'corazon-sin-pulsera-phone');
  await page.getByRole('button', { name: 'Conectar pulsera' }).tap();
  await page.getByRole('group', { name: 'Qué hace el pulso' }).waitFor();
  return { page, beat: (bpm) => page.evaluate((b) => window.__beat(b), bpm) };
}

it('sends the level only while the pulse is past the limit, and rests when readings end', async () => {
  const { page, beat } = await wearing();
  await beat(90);
  await page.getByRole('button', { name: 'Si pasa' }).tap();
  await page.getByText('90 pulsaciones. Salta al pasar de 120.').waitFor();
  await shot(page, 'corazon-si-pasa-phone');
  await page.locator('.touch').tap();
  await until(() => holds().length > 1);
  expect(holds().every((m) => m.level === 0)).toBe(true);
  await beat(130);
  await until(() => holds().at(-1).level === 40);
  await shot(page, 'corazon-en-marcha-phone');
  await beat(100);
  await until(() => holds().at(-1).level === 0);
  await beat(150);
  await until(() => holds().at(-1).level === 40);
  await until(() => holds().at(-1).level === 0 || Date.now() - holds().find((m) => m.level === 40).at > 15000);
  expect(holds().at(-1).level).toBe(0);
  await page.locator('.touch').tap();
  await until(() => last() === 'release');
});

it('beats with the heart, and comes back when the band does', async () => {
  const { page, beat } = await wearing();
  await beat(120);
  await page.getByText('Un toque por latido.').waitFor();
  await shot(page, 'corazon-late-phone');
  await page.locator('.touch').tap();
  await until(() => new Set(holds().map((m) => m.level)).size === 2);
  expect(new Set(holds().map((m) => m.level))).toEqual(new Set([40, 0]));
  await page.evaluate(() => window.__drop());
  await page.getByText('Pulsera desconectada.').waitFor();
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
  await page.getByText('No puedo leer el pulso de Mi Band.').waitFor();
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
  await shot(page, 'corazon-320');
  const ends = await page.locator('.touches button').evaluateAll((all) => all.map((b) => ((r) => (r.selectNodeContents(b), r.getBoundingClientRect()))(document.createRange())).map((r) => [r.left, r.right]));
  expect(ends).toHaveLength(6);
  ends.reduce((right, [left, end]) => (expect(left).toBeGreaterThan(right), end), 0);
  expect(ends.at(-1)[1]).toBeLessThan(320);
});
