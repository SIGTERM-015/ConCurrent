import { expect, it } from 'vitest';
import { PHONE, w, open, shot, linked, until, holds, fingers, centre } from './harness.mjs';

const VERA = { view: true, vibrate: true, sound: true, shock: false, maxIntensity: 55, maxDuration: 12, cooldown: 3, schedule: [{ day: 5, start: '19:00', end: '22:30' }], games: true, webhooks: false };

it('shows real grants and saves only what was changed', async () => {
  const { space, device } = w.seed();
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: VERA } });
  w.members.push({ spaceId: space.id, userId: 'leo', name: 'Leo', grants: {} });
  const page = await open(PHONE, { path: '/#/gente' });
  await page.getByText('Vibración y sonido, hasta 55 %').waitFor();
  await page.getByText('Sin permiso para este aparato').waitFor();
  await page.getByText('Lleva el aparato · Sin tope').waitFor();
  await shot(page, 'gente-phone');
  await page.getByRole('button', { name: /^Vera/ }).tap();
  expect(await page.getByRole('button', { name: 'Guardar' }).isDisabled()).toBe(true);
  await page.getByLabel('Electro').check();
  await shot(page, 'gente-vera-phone');
  await page.getByRole('button', { name: 'Guardar' }).tap();
  await page.getByText('Permiso guardado').waitFor();
  expect(w.members.find((m) => m.userId === 'vera').grants[device.id]).toEqual({ ...VERA, shock: true });
});

it('cannot open, and so cannot save, a grant that did not load', async () => {
  w.seed();
  const page = await open(PHONE);
  await linked(page);
  await page.context().route('**/members', (r) => r.fulfill({ status: 500, json: { error: 'internal_error' } }));
  await page.locator('.nav button', { hasText: 'Gente' }).tap();
  await page.getByText('No he podido cargar la lista.').waitFor();
  expect(await page.locator('.side .row').count()).toBe(0);
});

it('invites with everything off, and the guest opens the link and sees only what is theirs', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/gente' });
  await page.getByRole('button', { name: '+ Invitar' }).tap();
  for (const mode of ['Vibración', 'Sonido', 'Electro']) expect(await page.getByLabel(mode).isChecked()).toBe(false);
  await page.getByText('Solo mirar.').waitFor();
  await page.getByLabel('Vibración').check();
  await page.getByLabel(/^Tope/).fill('30');
  await shot(page, 'invitar-phone');
  await page.getByRole('button', { name: 'Crear enlace' }).tap();
  const url = await page.getByLabel('Enlace de invitación').inputValue();
  await shot(page, 'invitar-enlace-phone');
  expect(url.length).toBeGreaterThan(573);
  expect([...w.invitations.values()][0].grant).toMatchObject({ vibrate: true, sound: false, shock: false, maxIntensity: 30, games: false });

  const guest = await open(PHONE, { user: null, path: new URL(url).pathname });
  await linked(guest);
  await guest.getByText('Con Ada').waitFor();
  expect(await guest.locator('.nav button').allInnerTexts()).toEqual(['Control', 'Juegos', 'Widgets']);
  expect(await guest.locator('.mode-pill').allInnerTexts()).toEqual(['Vibración']);
  await shot(guest, 'invitado-phone');
  const touch = await fingers(guest);
  const at = await centre(guest.locator('.touch'));
  await touch.down(1, at);
  await touch.move(1, { x: at.x, y: at.y - 300 });
  await until(() => holds().at(-1)?.level === 30);
  await shot(guest, 'invitado-tope-phone');
  await touch.up(1);

  await page.getByRole('button', { name: 'Anular' }).tap();
  await page.getByText('Anular el enlace').waitFor();
  await page.waitForTimeout(100);
  await page.locator('.action.danger').tap();
  await page.getByText('Enlace anulado').waitFor();
  expect(w.invitations.size).toBe(0);
  w.drop(4403);
  await guest.getByText('Esta invitación terminó').waitFor();
});

it('a member sees no owner pages', async () => {
  const { space, device } = w.seed();
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: VERA } });
  const page = await open(PHONE, { user: 'vera', path: '/#/gente' });
  await page.getByText('Con Ada').waitFor();
  expect(await page.locator('.nav button').allInnerTexts()).toEqual(['Control', 'Juegos', 'Conexiones', 'Widgets']);
  await page.locator('.nav button', { hasText: 'Conexiones' }).tap();
  await page.getByText('Todavía no tienes ninguno propio.').waitFor();
  expect(await page.getByRole('button', { name: /Eliminar|Desvincular/ }).count()).toBe(0);
});
