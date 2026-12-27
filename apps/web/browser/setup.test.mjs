import { expect, it } from 'vitest';
import { PHONE, DESKTOP, w, open, shot, linked } from './harness.mjs';

for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP]]) {
  it(`takes an empty account to its first touch, resuming after every reload (${size})`, async () => {
    const page = await open(options);
    await page.getByText('¿Qué vas a controlar?').waitFor();
    await shot(page, `0-bienvenida-${size}`);
    await page.getByRole('button', { name: 'Añadir un aparato' }).click();
    const name = page.getByLabel('Nombre del aparato');
    await name.waitFor();
    await shot(page, `1-nombre-${size}`);
    await name.fill('Collar');
    await page.getByRole('button', { name: 'Seguir' }).click();
    await page.getByText('Elige la marca').waitFor();
    await page.reload();
    await page.getByText('Elige la marca').waitFor();
    await shot(page, `2-marca-${size}`);
    await page.getByRole('button', { name: /^PiShock/ }).click();
    await page.getByLabel('Usuario').fill('ada');
    await page.getByLabel('Clave de API').fill('una-clave');
    await shot(page, `3-cuenta-pishock-${size}`);
    w.providerError = 'PiShock authentication failed (HTTP 401)';
    await page.getByRole('button', { name: 'Conectar' }).click();
    await page.getByText('PiShock no reconoce el usuario o la clave.').waitFor();
    await shot(page, `4-clave-mala-${size}`);
    w.providerError = null;
    await page.getByRole('button', { name: 'Corregir los datos' }).click();
    await page.getByLabel('Usuario').fill('ada');
    await page.getByLabel('Clave de API').fill('la-buena');
    await page.getByRole('button', { name: 'Conectar' }).click();
    await page.getByRole('button', { name: /^Collar azul/ }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: /^Collar azul/ }).waitFor();
    expect(await page.getByRole('button', { name: /^Viejo/ }).isDisabled()).toBe(true);
    await shot(page, `5-cual-${size}`);
    await page.getByRole('button', { name: /^Collar azul/ }).click();
    await linked(page);
    await shot(page, `6-control-${size}`);

    expect(w.spaces).toHaveLength(1);
    expect(w.connections).toHaveLength(1);
    expect(w.devices).toMatchObject([{ name: 'Collar', kind: 'pishock' }]);
    expect(w.hits('PUT', /link$/).map((r) => r.body.remoteId)).toEqual(['shocker:1001']);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('la-buena');
    for (const r of w.requests) expect(r.url).not.toMatch(/token|bearer|sig/i);
  });
}

it('resumes at the link when only the link failed, without making a second device', async () => {
  const page = await open();
  await page.getByRole('button', { name: 'Añadir un aparato' }).click();
  await page.getByLabel('Nombre del aparato').fill('Pulsera');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await page.getByRole('button', { name: /^OpenShock/ }).click();
  await page.getByText('shockers.use').waitFor();
  await shot(page, '3-cuenta-openshock-phone');
  await page.getByLabel('Token de API').fill('token');
  await page.getByRole('button', { name: 'Conectar' }).click();
  await page.getByText('Tengo su identificador').click();
  await page.getByLabel('Identificador del aparato').fill('11111111-2222-4333-8444-555555555555');
  await page.context().route('**/link', (r) => r.abort());
  await page.getByRole('button', { name: 'Usar este' }).click();
  await page.getByText('No hay conexión con el servidor').waitFor();
  await page.context().unroute('**/link');
  await page.reload();
  await page.getByText('Conectar Pulsera').waitFor();
  await page.getByText('Tengo su identificador').click();
  await page.getByLabel('Identificador del aparato').fill('11111111-2222-4333-8444-555555555555');
  await page.getByRole('button', { name: 'Usar este' }).click();
  await linked(page);
  expect(w.devices).toHaveLength(1);
});

it('adds a second device from Aparatos with an account already saved', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/aparatos' });
  await page.getByText('Cuentas conectadas').waitFor();
  await shot(page, 'aparatos-phone');
  await page.getByRole('button', { name: 'Añadir un aparato' }).click();
  await page.getByLabel('Nombre del aparato').fill('Banda');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await page.getByRole('button', { name: /^PiShock/ }).click();
  await page.getByRole('button', { name: /^Casa/ }).click();
  await page.getByRole('button', { name: /^Collar azul/ }).click();
  await linked(page);
  expect(await page.locator('.device select').evaluate((s) => s.selectedOptions[0].text)).toBe('Banda (tuyo)');
  expect(w.connections).toHaveLength(1);
});

it('signs in with Clerk and can sign out before having any device', async () => {
  const out = await open(PHONE, { user: null });
  await out.getByText('Formulario de Clerk').waitFor();
  await shot(out, 'entrar-phone');
  const page = await open(PHONE);
  await page.getByRole('button', { name: 'Añadir un aparato' }).tap();
  await page.getByRole('button', { name: 'Dejarlo para luego' }).tap();
  await page.getByText('¿Qué vas a controlar?').waitFor();
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await page.getByRole('button', { name: 'Cerrar sesión' }).tap();
  await page.getByText('Formulario de Clerk').waitFor();
});

it('runs the demo only when asked, says so, and calls no API', async () => {
  const page = await open(DESKTOP, { user: null, path: '/?demo' });
  await page.locator('.strip', { hasText: 'Demo.' }).waitFor();
  await shot(page, 'demo-desktop');
  expect(w.requests.filter((r) => /api|config/.test(r.path))).toEqual([]);
});

it('does not delete an account that another device uses when its provider fails', async () => {
  const { space } = w.seed();
  w.providerError = 'PiShock did not answer';
  const page = await open();
  await linked(page);
  await page.locator('.nav button', { hasText: 'Aparatos' }).tap();
  await page.getByRole('button', { name: 'Añadir un aparato' }).tap();
  await page.getByLabel('Nombre del aparato').fill('Banda');
  await page.getByRole('button', { name: 'Seguir' }).tap();
  await page.getByRole('button', { name: /^PiShock/ }).tap();
  await page.getByRole('button', { name: /^Casa/ }).tap();
  await page.getByText('PiShock no responde.').waitFor();
  await page.getByRole('button', { name: 'Corregir los datos' }).tap();
  await page.getByRole('button', { name: /^Otra cuenta/ }).waitFor();
  expect(w.connections).toMatchObject([{ spaceId: space.id, label: 'Casa' }]);
});
