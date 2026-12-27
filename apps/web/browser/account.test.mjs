import { expect, it } from 'vitest';
import { DESKTOP, PHONE, linked, open, shot, w } from './harness.mjs';

const account = async (page) => {
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await page.getByRole('button', { name: 'Eliminar la cuenta' }).tap();
};
const answer = (page, what) => page.evaluate((name) => window.__asked[name](), what);
const ends = (page) => page.evaluate(() => sessionStorage.getItem('deleted'));

it('deletes the account once Clerk knows who it is, and everything of theirs first', async () => {
  w.contact = 'us@example.test';
  w.seed();
  const page = await open();
  await linked(page);
  await account(page);
  // Clerk's window must not be under a sheet.
  expect(await page.locator('dialog').count()).toBe(0);
  await answer(page, 'afterVerificationCancelled');
  await page.waitForTimeout(100);
  expect(await page.locator('dialog').count()).toBe(0);

  await account(page);
  await answer(page, 'afterVerification');
  await page.getByText('Se borran tus aparatos y todo lo tuyo.').waitFor();
  await shot(page, 'cuenta-eliminar');
  expect(w.hits('DELETE', /me$/).length).toBe(0);
  w.stopRefused = 'HTTP 500';
  await page.getByRole('button', { name: 'Eliminar', exact: true }).tap();
  await page.getByText('El aparato no ha confirmado la parada. Si sigues').waitFor();
  expect(await ends(page)).toBe(null);
  await page.getByRole('button', { name: 'Seguir de todas formas' }).tap();
  await page.getByText('Formulario de Clerk').waitFor();
  expect([w.devices, w.spaces, await ends(page)]).toEqual([[], [], '1']);
});

it('has a privacy page and terms, linked from where they matter', async () => {
  w.contact = 'us@example.test';
  w.seed();
  const page = await open(PHONE, { user: null });
  await page.getByText('Al entrar aceptas las condiciones.').waitFor();
  await shot(page, 'entrar-legal');
  await page.getByRole('link', { name: 'privacidad' }).tap();
  await page.getByRole('heading', { name: 'Privacidad', level: 1 }).waitFor();
  await shot(page, 'privacidad');
  expect(await page.getByRole('link', { name: 'us@example.test' }).getAttribute('href')).toBe('mailto:us@example.test');
  expect(await page.title()).toBe('Privacidad · ConCurrent');
  await page.getByRole('button', { name: 'English' }).tap();
  await page.getByRole('heading', { name: 'Privacy', level: 1 }).waitFor();

  const terms = await open({ ...DESKTOP, colorScheme: 'dark' }, { path: '/terms', user: null });
  await terms.getByRole('heading', { name: 'Condiciones', level: 1 }).waitFor();
  await shot(terms, 'condiciones-desktop');

  const inside = await open();
  await linked(inside);
  await inside.getByRole('button', { name: 'Tu cuenta' }).tap();
  await inside.getByRole('link', { name: 'Privacidad' }).waitFor();
  await shot(inside, 'cuenta-legal');
});

it('says nothing of them where nobody gave a contact', async () => {
  const page = await open(PHONE, { user: null });
  await page.getByText('Formulario de Clerk').waitFor();
  expect(await page.locator('.legal-links').count()).toBe(0);
});
