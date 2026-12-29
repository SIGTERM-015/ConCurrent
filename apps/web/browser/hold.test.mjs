import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, shot, linked, until, holds, last, number, fingers, centre, holding, knob, line, pick, sending } from './harness.mjs';

it('sends a few levels a second during a fast drag and lands where the finger is', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const { touch, at } = await holding(page);
  const { height } = await page.locator('.touch').boundingBox();
  await touch.move(1, { x: at.x, y: at.y - 10 });
  await until(async () => (await number(page)).startsWith(String(20 + Math.round((10 / height) * 100))));
  const from = Date.now();
  for (let i = 0; i < 60; i++) {
    await touch.move(1, { x: at.x, y: at.y - 10 - i * 2 });
    await page.waitForTimeout(12);
  }
  const seconds = (Date.now() - from) / 1000;
  expect(holds().filter((m) => m.at >= from).length).toBeLessThanOrEqual(seconds * 10 + 2);
  await page.waitForTimeout(150);
  expect(holds().at(-1).level).toBe(Number.parseInt(await number(page)));
  await shot(page, 'control-touched-phone');
  await touch.up(1);
  await until(() => last() === 'release');
});

it('Shock starts at the agreed level and sends exactly what it shows', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  for (let i = 0; i < 15; i++) await page.getByRole('button', { name: 'Subir: Nivel' }).tap();
  expect(await number(page)).toContain('35');
  await pick(page, 'Electro');
  expect(await number(page)).toContain('20');
  await shot(page, 'shock-phone');
  const touch = await fingers(page);
  await touch.down(1, await centre(page.locator('.touch')));
  await until(() => holds().length > 0);
  await touch.up(1);
  expect(holds()[0]).toMatchObject({ level: 20, mode: 'shock' });
});

it('comes back by itself after the link drops, without bringing the hold back', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const { touch } = await holding(page);
  w.drop();
  await until(() => w.requests.filter((r) => r.method === 'LIVE').length === 2);
  await linked(page);
  const count = holds().length;
  await page.waitForTimeout(900);
  expect(holds()).toHaveLength(count);
  await page.getByText('Se ha cortado la conexión').waitFor();
  await shot(page, 'connection-recovered-phone');
  await touch.up(1);
});

it('shows why the provider refused a hold', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const { touch } = await holding(page);
  w.push({ type: 'error', error: 'send_failed', detail: 'PiShock hub needs V3 firmware (HTTP 406)' });
  await page.getByText('El hub necesita el firmware V3.').waitFor();
  expect(last()).toBe('release');
  await shot(page, 'provider-reason-phone');
  await touch.up(1);
});

it('sends the ring under the finger, by touch and by sliding across', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Anillos' }).tap();
  const touch = await fingers(page);
  const at = await centre(page.locator('.touch'));
  const { height } = await page.locator('.touch').boundingBox();
  await touch.down(1, at);
  await touch.move(1, { x: at.x, y: at.y - height * 0.25 });
  await until(() => holds().at(-1)?.level === 50);
  await touch.move(1, { x: at.x, y: at.y - height * 0.45 });
  await until(() => holds().at(-1)?.level === 100);
  await touch.up(1);
  await until(() => last() === 'release');
  expect(holds()[0].level).toBe(20);
});

it('a tap sends its level for its time, and lets go by itself', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Toque' }).tap();
  await knob(page, 'Duración').fill('800');
  await page.locator('.touch').tap();
  await until(() => last() === 'release');
  const [first, end] = [holds()[0], w.messages.at(-1)];
  expect(new Set(holds().map((m) => m.level))).toEqual(new Set([20]));
  expect(end.at - first.at).toBeGreaterThan(700);
  expect(end.at - first.at).toBeLessThan(1100);
});

it('a draw stays inside its range', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Azar' }).tap();
  await knob(page, 'Nivel más alto').fill('35');
  await knob(page, 'Nivel más bajo').fill('30');
  await page.locator('.touch').tap();
  await until(() => last() === 'release');
  expect(holds()[0].level).toBeGreaterThanOrEqual(30);
  expect(holds()[0].level).toBeLessThanOrEqual(35);
});

it('a rhythm goes on after the finger lifts, takes changes while it plays, and ends on the next tap', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await pick(page, 'Electro');
  await page.getByRole('button', { name: 'Ritmo', exact: true }).tap();
  await page.getByRole('button', { name: 'Pulso' }).tap();
  await knob(page, 'Nivel más alto').fill('60');
  await page.locator('.touch').tap();
  const levels = () => holds().map((m) => m.level).filter((l, i, all) => l !== all[i - 1]);
  await until(() => levels().length >= 3);
  expect(levels().slice(0, 3)).toEqual([60, 0, 60]);
  expect(holds().every((m) => m.mode === 'shock')).toBe(true);
  await knob(page, 'Nivel más alto').fill('80');
  await until(() => levels().includes(80));
  await shot(page, 'rhythm-phone');
  await page.locator('.touch').tap();
  await until(() => last() === 'release');
  await page.waitForTimeout(700);
  expect(last()).toBe('release');
});

it('says nothing under the print, at rest or during the hold, keeps the mode as it is, and marks where the level is', async () => {
  w.seed();
  for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP], ['short', { ...PHONE, viewport: { width: 360, height: 640 } }]]) {
    const page = await open(options);
    await linked(page);
    expect(await page.locator('.line p').innerText()).toBe('');
    const height = async () => -(await page.locator('.dial.left .knob').boundingBox()).y;
    const low = await height();
    await shot(page, `guide-${size}`);
    if (size === 'desktop') continue;
    const mode = () => page.locator('.mode').evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color, e.offsetWidth, e.innerHTML].join());
    const atRest = await mode();
    const { touch, at } = await holding(page);
    await sending(page);
    expect([await page.locator('.line p').innerText(), await mode()]).toEqual(['', atRest]);
    await touch.move(1, { x: at.x, y: at.y - 120 });
    await until(async () => (await height()) > low + 20);
    await shot(page, `guide-${size}-pressed`);
    await touch.up(1);
    for (const [way, file] of Object.entries({ Anillos: 'rings', Toque: 'tap', Azar: 'random', Ritmo: 'rhythm' })) {
      await page.getByRole('button', { name: way, exact: true }).tap();
      await shot(page, `guide-${size}-${file}`);
    }
  }
});

it('moving the level while a tap plays moves what is being sent', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Toque' }).tap();
  await knob(page, 'Duración').fill('3000');
  await page.locator('.touch').tap();
  await until(() => holds().length > 0);
  await knob(page, 'Nivel').fill('45');
  await until(() => holds().at(-1).level === 45);
  await page.waitForTimeout(400);
  expect(holds().at(-1).level).toBe(45);
  await page.locator('.touch').tap();
  await until(() => last() === 'release');
  expect(await number(page)).toContain('45');
});
