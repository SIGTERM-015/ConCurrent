import { expect, it } from 'vitest';
import { PHONE, w, open, shot, linked, until, holds, last, number } from './harness.mjs';

const pushed = () => holds().map((m) => m.level);
async function playing(game, options = PHONE) {
  const page = await open(options);
  await linked(page);
  await page.getByRole('button', { name: 'Juegos', exact: true }).tap();
  await page.getByRole('button', { name: game, exact: true }).tap();
  return page;
}

it('roulette sends nothing on an empty chamber, and the mode, level and time on screen on the live one', async () => {
  w.seed();
  const page = await playing('Ruleta');
  await page.evaluate(() => (Math.random = () => 0.4));
  // Coming back begins a new round.
  await page.getByRole('button', { name: 'Toque', exact: true }).tap();
  await page.getByRole('button', { name: 'Juegos', exact: true }).tap();
  await page.getByRole('button', { name: 'Electro' }).tap();
  await page.getByLabel('Nivel', { exact: true }).fill('35');
  await page.locator('.caption').getByText('Una de las seis suelta 35 % durante 1 s.').waitFor();
  await shot(page, 'ruleta-phone');
  const print = page.locator('.touch');
  await print.tap();
  await page.locator('.caption').getByText('Quedan 5. Toca para probar otra.').waitFor();
  await print.tap();
  await page.locator('.caption').getByText('Quedan 4. Toca para probar otra.').waitFor();
  await shot(page, 'ruleta-vacia-phone');
  expect(holds()).toHaveLength(0);
  await print.tap();
  await page.locator('.caption').getByText('¡Te ha tocado!').waitFor();
  await shot(page, 'ruleta-tocado-phone');
  await until(() => last() === 'release');
  const sent = holds();
  expect(sent.every((m) => m.level === 35 && m.mode === 'shock')).toBe(true);
  expect(w.messages.at(-1).at - sent[0].at).toBeGreaterThan(800);
  expect(w.messages.at(-1).at - sent[0].at).toBeLessThan(1400);
  await page.locator('.caption').getByText('Toca para otra ronda.').waitFor();
});

it('leaving while a game plays stops it', async () => {
  w.seed();
  const page = await playing('Adivina');
  await page.getByLabel('Duración').fill('10000');
  await page.locator('.touch').tap();
  await until(() => holds().length > 0);
  await page.getByRole('button', { name: 'Acceso', exact: true }).tap();
  await until(() => last() === 'release');
});

it('guess keeps the level secret until the answer, marked on the print', async () => {
  w.seed();
  const page = await playing('Adivina');
  await page.getByLabel('Nivel más alto').fill('60');
  await page.getByLabel('Nivel más bajo').fill('20');
  await shot(page, 'adivina-phone');
  await page.locator('.touch').tap();
  await until(() => holds().length > 0);
  const [level] = pushed();
  expect(level).toBeGreaterThanOrEqual(20);
  expect(level).toBeLessThanOrEqual(60);
  expect(await page.locator('.control').innerText()).not.toMatch(new RegExp(`\\b${level} ?%`));
  await page.locator('.caption').getByText('¿Cuánto era?').waitFor();
  await until(() => last() === 'release');
  const before = holds().length;
  expect(await number(page)).toContain('?');
  const box = await page.locator('.touch').boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByRole('button', { name: 'Creo que 40 %' }).waitFor();
  await page.getByRole('button', { name: 'Más', exact: true }).tap();
  await shot(page, 'adivina-marcado-phone');
  await page.getByRole('button', { name: 'Creo que 41 %' }).tap();
  await page.locator('.caption').getByText(`Era ${level} %, has dicho 41 %. Toca para otra.`).waitFor();
  await shot(page, 'adivina-resultado-phone');
  expect(holds()).toHaveLength(before);
});

it('a refused game is not guessed', async () => {
  w.seed();
  const page = await playing('Adivina');
  await page.getByLabel('Duración').fill('5000');
  await page.locator('.touch').tap();
  await until(() => holds().length > 0);
  w.push({ type: 'error', error: 'cooldown' });
  await page.locator('.caption').getByText('No se envía nada').waitFor();
  expect(await page.getByRole('group', { name: 'Tu respuesta' }).count()).toBe(0);
});

it('games are only there for whoever may play', async () => {
  const { space, device } = w.seed();
  const grant = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 25, maxDuration: null, cooldown: 0, games: false, webhooks: false };
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: grant } });
  const page = await open(PHONE, { user: 'vera' });
  await linked(page);
  await page.getByRole('button', { name: 'Ritmo', exact: true }).waitFor();
  expect(await page.getByRole('button', { name: 'Juegos' }).count()).toBe(0);
});
