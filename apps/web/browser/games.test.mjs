import { expect, it } from 'vitest';
import { PHONE, w, open, shot, linked, until, holds, last, number, knob, pick, lent } from './harness.mjs';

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
  await pick(page, 'Electro');
  await knob(page, 'Nivel').fill('35');
  // The level is the big number and the time is at its side. Nothing more is said before the first one.
  expect([await number(page), await page.locator('.dial.right small').innerText(), await page.locator('.line p').innerText()]).toEqual([expect.stringContaining('35'), 'Dura 1 s', '']);
  await shot(page, 'roulette-phone');
  const print = page.locator('.touch');
  await print.tap();
  await page.locator('.line').getByText('Quedan 5', { exact: true }).waitFor();
  await print.tap();
  await page.locator('.line').getByText('Quedan 4', { exact: true }).waitFor();
  await shot(page, 'roulette-empty-phone');
  expect(holds()).toHaveLength(0);
  await print.tap();
  await page.locator('.line').getByText('Te ha tocado').waitFor();
  await shot(page, 'roulette-hit-phone');
  await until(() => last() === 'release');
  const sent = holds();
  expect(sent.every((m) => m.level === 35 && m.mode === 'shock')).toBe(true);
  expect(w.messages.at(-1).at - sent[0].at).toBeGreaterThan(800);
  expect(w.messages.at(-1).at - sent[0].at).toBeLessThan(1400);
  await linked(page);
  await page.locator('.line').getByText('Te ha tocado').waitFor();
});

it('leaving while a game plays stops it', async () => {
  w.seed();
  const page = await playing('Adivina');
  await knob(page, 'Duración').fill('10000');
  await page.locator('.touch').tap();
  await until(() => holds().length > 0);
  await page.getByRole('button', { name: 'Acceso', exact: true }).tap();
  await until(() => last() === 'release');
});

it('guess keeps the level secret until the answer, marked on the print', async () => {
  w.seed();
  const page = await playing('Adivina');
  await knob(page, 'Nivel más alto').fill('60');
  await knob(page, 'Nivel más bajo').fill('20');
  await shot(page, 'guess-phone');
  await page.locator('.touch').tap();
  await until(() => holds().length > 0);
  const [level] = pushed();
  expect(level).toBeGreaterThanOrEqual(20);
  expect(level).toBeLessThanOrEqual(60);
  expect(await page.locator('.control').innerText()).not.toMatch(new RegExp(`\\b${level} ?%`));
  await page.locator('.line').getByText('¿Cuánto era?').waitFor();
  await until(() => last() === 'release');
  const before = holds().length;
  expect(await number(page)).toContain('?');
  const box = await page.locator('.touch').boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByRole('button', { name: 'Responder 40 %' }).waitFor();
  await page.getByRole('button', { name: 'Más', exact: true }).tap();
  await shot(page, 'guess-marked-phone');
  await page.getByRole('button', { name: 'Responder 41 %' }).tap();
  await page.locator('.line').getByText(`Era ${level} %, has dicho 41 %`).waitFor();
  await shot(page, 'guess-result-phone');
  expect(holds()).toHaveLength(before);
});

it('a refused game is not guessed', async () => {
  w.seed();
  const page = await playing('Adivina');
  await knob(page, 'Duración').fill('5000');
  await page.locator('.touch').tap();
  await until(() => holds().length > 0);
  w.push({ type: 'error', error: 'cooldown' });
  await page.locator('.line').getByText('Espera un poco antes del siguiente.').waitFor();
  expect(await page.getByRole('group', { name: 'Tu respuesta' }).count()).toBe(0);
});

it('games are only there for whoever may play', async () => {
  const { space, device } = w.seed();
  const grant = lent({ maxIntensity: 25, maxDuration: null });
  w.lend(space, 'vera', { [device.id]: grant });
  const page = await open(PHONE, { user: 'vera' });
  await linked(page);
  await page.getByRole('button', { name: 'Ritmo', exact: true }).waitFor();
  expect(await page.getByRole('button', { name: 'Juegos' }).count()).toBe(0);
});
