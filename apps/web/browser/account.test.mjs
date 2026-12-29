import { expect, it } from 'vitest';
import { DESKTOP, PHONE, fits, linked, open, shot, w } from './harness.mjs';

const account = async (page) => {
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await page.getByRole('heading', { name: 'Tu cuenta', level: 1 }).waitFor();
  // It is not beside what is done every day.
  expect(await page.getByRole('button', { name: 'Eliminar la cuenta' }).count()).toBe(0);
  await page.getByRole('link', { name: /^Perfil/ }).tap();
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
  await shot(page, 'account-delete');
  expect(w.hits('DELETE', /me$/).length).toBe(0);
  w.stopRefused = 'HTTP 500';
  await page.getByRole('button', { name: 'Eliminar', exact: true }).tap();
  await page.getByText('El aparato no ha confirmado la parada. Apágalo o quítatelo antes de seguir.').waitFor();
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
  await shot(page, 'sign-in-legal');
  await page.getByRole('link', { name: 'privacidad' }).tap();
  await page.getByRole('heading', { name: 'Privacidad', level: 1 }).waitFor();
  await shot(page, 'privacy');
  expect(await page.getByRole('link', { name: 'us@example.test' }).getAttribute('href')).toBe('mailto:us@example.test');
  expect(await page.title()).toBe('Privacidad · ConCurrent');
  await page.getByRole('button', { name: 'English' }).tap();
  await page.getByRole('heading', { name: 'Privacy', level: 1 }).waitFor();

  const terms = await open({ ...DESKTOP, colorScheme: 'dark' }, { path: '/terms', user: null });
  await terms.getByRole('heading', { name: 'Condiciones', level: 1 }).waitFor();
  await shot(terms, 'terms-desktop');

  const inside = await open();
  await linked(inside);
  await inside.getByRole('button', { name: 'Tu cuenta' }).tap();
  await inside.getByRole('link', { name: 'Privacidad' }).waitFor();
  await shot(inside, 'account-legal');
});

it('says nothing of them where nobody gave a contact', async () => {
  const page = await open(PHONE, { user: null });
  await page.getByText('Formulario de Clerk').waitFor();
  expect(await page.locator('.legal-links').count()).toBe(0);
});

it('does not send a name that is only spaces', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await page.getByRole('link', { name: 'Perfil Ada · ada@example.test' }).tap();
  const name = page.getByLabel('Tu nombre para quien invites');
  await name.fill('   ');
  await name.press('Enter');
  expect(await name.evaluate((el) => el.validity.valid)).toBe(false);
  await name.fill('Ada L.');
  await name.press('Enter');
  await page.getByText('Guardado').first().waitFor();
  expect(w.hits('PATCH', /members/).map((r) => r.body)).toEqual([{ name: 'Ada L.' }]);
});

it('goes back to the page that it opened from, and fits the narrowest screen', async () => {
  w.contact = 'us@example.test';
  w.seed();
  const page = await open({ ...PHONE, viewport: { width: 320, height: 568 } });
  await linked(page);
  await page.getByRole('button', { name: 'Aparatos', exact: true }).tap();
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await page.getByRole('heading', { name: 'Tu cuenta', level: 1 }).waitFor();
  await fits(page, 'account');
  for (const name of ['Perfil', 'Aspecto', 'Accesibilidad']) {
    await page.getByRole('link', { name: new RegExp(`^${name}`) }).tap();
    await page.getByRole('heading', { name, level: 1 }).waitFor();
    await fits(page, name);
    await shot(page, `account-320-${name}`);
    await page.getByRole('link', { name: 'Tu cuenta' }).tap();
  }
  await page.getByRole('link', { name: 'Aparatos' }).tap();
  await page.getByRole('heading', { name: 'Aparatos', level: 1 }).waitFor();
});

it('lets them sign out also when their devices do not load', async () => {
  w.seed();
  const init = `(() => {
    const real = window.fetch;
    window.fetch = (what, ...rest) => (String(what.url ?? what).includes('/api/') ? Promise.reject(new TypeError('Failed to fetch')) : real(what, ...rest));
  })();`;
  const page = await open(PHONE, { init });
  await page.getByRole('heading', { name: 'Sin conexión' }).waitFor();
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await page.getByRole('button', { name: 'Cerrar sesión' }).tap();
  await page.getByText('Formulario de Clerk').waitFor();
});
