import { expect, it } from 'vitest';
import { PHONE, w, open, shot, linked, until, holds, holding, fingers, centre } from './harness.mjs';

const VERA = { view: true, vibrate: true, sound: true, shock: false, maxIntensity: 55, maxDuration: 12, cooldown: 3, schedule: [{ day: 5, start: '19:00', end: '22:30' }], games: true, webhooks: false };

it('shows real grants and saves only what was changed', async () => {
  const { space, device } = w.seed();
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: VERA } });
  w.members.push({ spaceId: space.id, userId: 'leo', name: 'Leo', grants: {} });
  const page = await open(PHONE, { path: '/#/acceso' });
  await page.getByText('Vibración y sonido, hasta 55 %').waitFor();
  await page.getByText('Sin permiso para este aparato').waitFor();
  await page.getByRole('button', { name: /^Vera/ }).waitFor();
  expect(await page.locator('.side .row .opens strong').allInnerTexts()).toEqual(['Vera', 'Leo']);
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
  await page.locator('.nav button', { hasText: 'Acceso' }).tap();
  await page.getByText('La lista no ha cargado.').waitFor();
  expect(await page.locator('.side .row').count()).toBe(0);
});

it('makes a public link with everything off, and whoever opens it gets in without an account and sees only what is theirs', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/acceso' });
  await page.getByRole('button', { name: '+ Invitar' }).tap();
  await page.getByRole('button', { name: 'Enlace público' }).tap();
  for (const mode of ['Vibración', 'Sonido', 'Electro']) expect(await page.getByLabel(mode).isChecked()).toBe(false);
  await page.getByText('Solo mirar.').waitFor();
  await page.getByLabel('Vibración').check();
  await page.getByLabel(/^Intensidad/).fill('30');
  await shot(page, 'invitar-phone');
  await page.getByRole('button', { name: 'Crear enlace' }).tap();
  const url = await page.getByLabel('Enlace de invitación').inputValue();
  await shot(page, 'invitar-enlace-phone');
  await page.getByText('No caduca. No hace falta cuenta.').waitFor();
  expect(await page.locator('.code').innerText()).toBe([...w.invitations.keys()][0]);
  expect([...w.invitations.values()][0].grant).toMatchObject({ vibrate: true, sound: false, shock: false, maxIntensity: 30, games: false });

  const guest = await open(PHONE, { user: null });
  await guest.getByText('Tengo un código de invitación').tap();
  await shot(guest, 'entrar-codigo-phone');
  await guest.getByLabel('Código de invitación').fill(url.split('/g/')[1]);
  await guest.getByRole('button', { name: 'Usar código' }).tap();
  await linked(guest);
  await guest.getByText('De Ada', { exact: true }).waitFor();
  expect(await guest.locator('.nav button').allInnerTexts()).toEqual(['Control']);
  expect(await guest.locator('.mode-pill').allInnerTexts()).toEqual(['Vibración']);
  await shot(guest, 'invitado-phone');
  const touch = await fingers(guest);
  const at = await centre(guest.locator('.touch'));
  await touch.down(1, at);
  await touch.move(1, { x: at.x, y: at.y - 300 });
  await until(() => holds().at(-1)?.level === 30);
  await shot(guest, 'invitado-tope-phone');
  await touch.up(1);

  await page.getByRole('button', { name: 'Cerrar' }).tap();
  await page.getByText('Vibración, hasta 30 % · No caduca').waitFor();
  await shot(page, 'enlace-publico-phone');
  await page.getByRole('button', { name: /^Enlace público/ }).tap();
  await page.getByRole('button', { name: 'Anular' }).tap();
  await page.getByText('Anular el enlace').waitFor();
  await page.waitForTimeout(100);
  await page.locator('.action.danger').tap();
  await page.getByText('Enlace anulado').waitFor();
  expect(w.invitations.size).toBe(0);
  w.drop(4403);
  await guest.getByText('Invitación terminada').waitFor();
});

const inviteVera = async (page) => {
  await page.getByRole('button', { name: '+ Invitar' }).tap();
  await page.getByLabel('Su nombre').fill('Vera');
  await page.getByLabel('Vibración').check();
  await page.getByRole('button', { name: 'Crear enlace' }).tap();
  return new URL(await page.getByLabel('Enlace de invitación').inputValue()).pathname;
};

it('invites someone without a device for good: who invites, sign in, and straight to the control', async () => {
  const { space, device } = w.seed();
  w.members[0].name = null;
  const page = await open(PHONE, { path: '/#/acceso' });
  await page.getByText('Nadie todavía.').waitFor();
  await page.getByRole('button', { name: '+ Invitar' }).tap();
  await page.getByLabel('Tu nombre').fill('Ada');
  await shot(page, 'invitar-fijo-phone');
  await page.getByRole('button', { name: 'Cerrar' }).tap();
  await page.locator('dialog').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: '+ Invitar' }).tap();
  await page.getByLabel('Tu nombre').fill('Ada');
  await page.getByLabel('Su nombre').fill('Vera');
  await page.getByLabel('Vibración').check();
  await page.getByRole('button', { name: 'Crear enlace' }).tap();
  const path = new URL(await page.getByLabel('Enlace de invitación').inputValue()).pathname;
  await shot(page, 'enlace-fijo-phone');

  const out = await open(PHONE, { user: null, path });
  await out.getByRole('heading', { name: 'Ada te invita' }).waitFor();
  await out.getByText('Collar. Vibración, hasta 20 %.').waitFor();
  await out.getByText('Formulario de Clerk').waitFor();
  await shot(out, 'te-invita-phone');

  const vera = await open(PHONE, { user: 'vera', path });
  await linked(vera);
  await vera.getByText('De Ada', { exact: true }).waitFor();
  expect(new URL(vera.url()).pathname).toBe('/');
  await vera.reload();
  await vera.getByText('De Ada', { exact: true }).waitFor();

  const leo = await open(PHONE, { user: 'leo', path });
  await leo.getByText('Enlace ya usado').waitFor();
  await leo.getByRole('link', { name: 'Ir a ConCurrent' }).tap();
  await leo.getByText('¿Qué vas a controlar?').waitFor();

  await page.reload();
  await page.getByRole('button', { name: /^Vera/ }).tap();
  await page.getByRole('button', { name: 'Quitar acceso' }).tap();
  await page.getByRole('button', { name: 'Quitar', exact: true }).tap();
  await page.getByText('Acceso quitado').waitFor();
  expect(w.members).toMatchObject([{ spaceId: space.id, userId: 'ada', name: 'Ada' }]);
  expect(w.devices).toMatchObject([{ id: device.id }]);
});

it('keeps the links that were sent, to change what they allow or take them back', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/acceso' });
  const path = await inviteVera(page);
  await page.getByRole('button', { name: 'Cerrar' }).tap();
  await page.reload();
  await page.getByText('Vibración, hasta 20 % · Sin usar').waitFor();
  await shot(page, 'enlaces-phone');
  await page.getByRole('button', { name: /^Vera/ }).tap();
  expect(await page.getByLabel('Enlace de invitación').inputValue()).toBe(w.origin + path);
  await page.getByText('Cambiar permisos').tap();
  await page.getByLabel('Electro').check();
  await page.getByRole('button', { name: 'Guardar' }).tap();
  await page.getByText('Vibración y electro, hasta 20 % · Sin usar').waitFor();
  await page.getByRole('button', { name: /^Vera/ }).tap();
  await page.getByRole('button', { name: 'Anular' }).tap();
  await page.locator('.action.danger').tap();
  await page.getByText('Enlace anulado').waitFor();
  expect(w.invitations.size).toBe(0);
  const late = await open(PHONE, { user: null, path });
  await late.getByText('Invitación terminada').waitFor();
});

it('someone new types the code they were sent, or pastes its link', async () => {
  w.seed();
  const owner = await open(PHONE, { path: '/#/acceso' });
  const path = await inviteVera(owner);
  const page = await open(PHONE, { user: 'vera' });
  await shot(page, 'codigo-phone');
  await page.getByLabel('Código de invitación').fill('https://example.com/');
  await page.getByRole('button', { name: 'Usar código' }).tap();
  await page.getByText('Ese código no es válido.').waitFor();
  await page.getByLabel('Código de invitación').fill(path.slice(3).toLowerCase());
  await page.getByRole('button', { name: 'Usar código' }).tap();
  await linked(page);
});

it('a member sees who shared with them, and nothing of the owner', async () => {
  const { space, device } = w.seed();
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: VERA } });
  const page = await open(PHONE, { user: 'vera', path: '/#/acceso' });
  await page.getByRole('heading', { name: 'Compartido contigo' }).waitFor();
  expect(await page.locator('.nav button').allInnerTexts()).toEqual(['Control', 'Acceso', 'Aparatos']);
  expect(await page.getByRole('button', { name: /Invitar|Pausar|Crear clave|Avisar/ }).count()).toBe(0);
  // Nothing to put in it.
  expect(await page.getByText('Avanzado').isVisible()).toBe(false);
  await page.locator('.nav button', { hasText: 'Aparatos' }).tap();
  await page.getByText('No tienes ninguno propio.').waitFor();
  expect(await page.getByRole('button', { name: /Quitar|Collar/ }).count()).toBe(0);
});

it('pauses everyone in one tap, and they see it at once', async () => {
  const { space, device } = w.seed();
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: VERA } });
  const page = await open(PHONE, { path: '/#/acceso' });
  const vera = await open(PHONE, { user: 'vera' });
  await linked(vera);
  const { touch } = await holding(vera);
  await page.getByRole('button', { name: 'Pausar a todos' }).tap();
  await page.getByText('Solo tú puedes usar Collar.').waitFor();
  await shot(page, 'pausa-gente-phone');
  await vera.getByText('Ada lo ha pausado.').waitFor();
  await touch.up(1);
  await shot(vera, 'pausa-invitada-phone');
  const before = holds().length;
  await touch.down(1, await centre(vera.locator('.touch')));
  await vera.waitForTimeout(500);
  await touch.up(1);
  expect(holds()).toHaveLength(before);
  await page.getByRole('button', { name: 'Reanudar' }).tap();
  await vera.getByText('Mantén pulsado y desliza').waitFor();
  expect(w.members.find((m) => m.userId === 'vera').grants[device.id]).toEqual(VERA);
});

for (const [size, options] of [['phone', PHONE], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`turns one person off and on, and nobody else (${size})`, async () => {
    const { space, device } = w.seed();
    const grantOf = (id) => w.members.find((m) => m.userId === id).grants[device.id];
    for (const [userId, name] of [['vera', 'Vera'], ['leo', 'Leo']]) w.members.push({ spaceId: space.id, userId, name, grants: { [device.id]: { ...VERA } } });
    w.invitations.set('AAAA-BBBB-CCCC', { kind: 'guest', name: 'Fiesta', grant: { ...VERA }, devices: [device.id] });
    const page = await open(options, { path: '/#/acceso' });
    const vera = await open(PHONE, { user: 'vera' });
    const leo = await open(PHONE, { user: 'leo' });
    await Promise.all([linked(vera), linked(leo)]);
    const { touch } = await holding(vera);
    const flip = page.getByRole('switch', { name: 'Vera puede usarlo' });
    expect(await flip.getAttribute('aria-checked')).toBe('true');
    await flip.tap();
    await vera.getByText('Ada lo ha pausado.').waitFor();
    await touch.up(1);
    await until(async () => (await flip.getAttribute('aria-checked')) === 'false' && (await flip.isEnabled()));
    expect(grantOf('vera')).toEqual({ ...VERA, paused: true });
    expect(grantOf('leo')).toEqual(VERA);
    await page.getByRole('switch', { name: 'Fiesta puede usarlo' }).tap();
    await until(() => w.invitations.get('AAAA-BBBB-CCCC').grant.paused === true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.waitForTimeout(200);
    await shot(page, `interruptor-${size}`);
    const before = holds().length;
    const other = await holding(leo);
    await other.touch.up(1);
    expect(holds().length).toBeGreaterThan(before);
    await flip.tap();
    await vera.getByText('Mantén pulsado y desliza').waitFor();
    expect(grantOf('vera')).toEqual(VERA);
  });

it('makes a key for an assistant, with its address', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/acceso' });
  await page.getByText('Avanzado').tap();
  await page.getByRole('button', { name: '+ Crear clave' }).tap();
  await page.getByLabel('Vibración').check();
  await shot(page, 'clave-nueva-phone');
  await page.getByRole('button', { name: 'Crear clave', exact: true }).tap();
  expect(await page.getByLabel('Dirección MCP, para una IA', { exact: true }).inputValue()).toBe(w.origin + '/mcp');
  expect(await page.getByLabel('Dirección de la API', { exact: true }).inputValue()).toBe(w.origin + '/api/v1');
  expect(await page.getByLabel('Clave', { exact: true }).inputValue()).toBe('cg_' + [...w.invitations.keys()][0]);
  await shot(page, 'clave-lista-phone');
  await page.getByRole('button', { name: 'Cerrar' }).tap();
  await page.getByText('Vibración, hasta 20 % · No caduca').waitFor();
});

it('gives everything without limits in one tap, and comes back to what was set by hand', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/acceso' });
  await page.getByRole('button', { name: '+ Invitar' }).tap();
  await page.getByRole('button', { name: 'Enlace público' }).tap();
  await page.getByLabel('Sonido').check();
  await page.getByLabel('Tiempo máximo seguido').selectOption('Sin límite');
  await shot(page, 'permisos-a-medida-phone');
  await page.getByRole('button', { name: 'Sin límites' }).tap();
  await page.getByText('Todo, sin límites.').waitFor();
  await shot(page, 'permisos-sin-limites-phone');
  await page.getByRole('button', { name: 'Con límites' }).tap();
  await page.getByText('Sonido, hasta 20 %.').waitFor();
  await page.getByRole('button', { name: 'Sin límites' }).tap();
  await page.getByRole('button', { name: 'Crear enlace' }).tap();
  const url = await page.getByLabel('Enlace de invitación').inputValue();
  expect([...w.invitations.values()][0].grant).toEqual({ view: true, vibrate: true, sound: true, shock: true, maxIntensity: 100, maxDuration: null, cooldown: 0, games: true, webhooks: false });
  const guest = await open(PHONE, { user: null, path: new URL(url).pathname });
  await linked(guest);
  expect(await guest.locator('.mode-pill').allInnerTexts()).toEqual(['Vibración', 'Sonido', 'Electro']);
});
