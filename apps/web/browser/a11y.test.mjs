import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, hubApp, linked, shot, until } from './harness.mjs';

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
/** What the WCAG 2.2 AA rules and axe's best practices find on the page as it is now, one line each. */
async function problems(page, where) {
  await page.evaluate(axe);
  const found = await page.evaluate(() =>
    window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }).then(({ violations }) =>
      violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')} ${n.any[0]?.message ?? n.failureSummary}`)),
    ),
  );
  return found.map((line) => `${where} · ${line}`);
}
const grant = { view: true, vibrate: true, sound: true, shock: false, maxIntensity: 40, maxDuration: 5, cooldown: 0, games: true, webhooks: false };

const dark = { colorScheme: 'dark' };
// Each layout in each palette. What a nightly adds is on both layouts and in both palettes.
for (const [size, options, nightly] of [
  ['phone', PHONE],
  ['nightly desktop', DESKTOP, true],
  ['nightly phone, dark', { ...PHONE, ...dark }, true],
  ['desktop, dark', { ...DESKTOP, ...dark }],
])
  it(`has no accessibility problem on any screen (${size})`, async () => {
    w.nightly = !!nightly;
    const { space, device } = w.seed();
    w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: grant } });
    w.uses = [{ id: 1, at: new Date().toISOString(), who: 'member', name: 'Vera', app: null, mode: 'shock', intensity: 30, durationMs: 1500 }];
    const page = await open(options);
    await linked(page);
    const found = await problems(page, 'Control');
    const visit = async (where, act) => {
      await act();
      await page.waitForTimeout(150);
      found.push(...(await problems(page, where)));
    };
    const close = () => page.getByRole('button', { name: 'Cerrar', exact: true }).click();
    const button = (name) => page.getByRole('button', { name, exact: true });
    await visit('Electro', () => button('Electro').click());
    await visit('Vibrar antes', () => page.getByLabel('Vibrar antes').selectOption('Antes de cada descarga'));
    for (const touch of ['Anillos', 'Toque', 'Azar', 'Ritmo']) await visit(touch, () => button(touch).click());
    await visit('Cuenta', () => button('Tu cuenta').click());
    await close();
    await visit('Acceso', () => button('Acceso').click());
    await visit('Permisos', () => page.getByRole('button', { name: /Vera/ }).first().click());
    await close();
    await visit('Invitar', () => button('+ Invitar').click());
    await close();
    await visit('Historial', () => page.getByRole('button', { name: /^Historial/ }).click());
    await close();
    await visit('Avanzado', () => page.getByText('Avanzado').click());
    await visit('Ruleta', async () => {
      await button('Control').click();
      await button('Juegos').click();
    });
    await visit('Adivina', () => button('Adivina').click());
    await visit('Adivina, la respuesta', async () => {
      await page.locator('.touch').click();
      await page.getByRole('group', { name: 'Tu respuesta' }).waitFor();
    });
    await visit('Aparatos', () => button('Aparatos').click());
    expect(await page.title()).toBe('Aparatos · ConCurrent');
    await visit('Un aparato', () => page.locator('.side .row').first().click());
    await close();
    await visit('Puesto', async () => {
      await button('Control').click();
      await page.locator('button.link').click();
    });
    await visit('En pausa', () => page.getByRole('button', { name: /^Pausar 10 min/ }).click());
    await visit('Quitado', async () => {
      await page.locator('button.link').click();
      await page.getByRole('button', { name: /^Me lo quito/ }).click();
    });
    await visit('Botón', () => page.goto(w.origin + '/?boton'));
    await visit('Cable', async () => {
      await page.goto(w.origin + '/?cable=nonce-of-the-cable&hub=Next&shockers=420,421&phone=Pixel');
      await page.getByLabel('Shocker 420').waitFor();
    });
    const nobody = await open(options, { user: 'leo' });
    await nobody.getByRole('heading', { level: 1 }).waitFor();
    found.push(...(await problems(nobody, 'Bienvenida')));
    await nobody.goto(w.origin + '/?cable=nonce-of-the-cable&hub=Next&shockers=420&phone=Pixel');
    await nobody.getByRole('heading', { name: 'No tienes ningún PiShock' }).waitFor();
    found.push(...(await problems(nobody, 'Cable, sin aparatos')));
    const out = await open(options, { user: null });
    await out.getByRole('heading', { name: 'Entra' }).waitFor();
    found.push(...(await problems(out, 'Entrar')));
    const offline = await open(options, { user: null, init: hubApp() });
    await linked(offline);
    found.push(...(await problems(offline, 'Modo offline')));
    await offline.getByRole('button', { name: 'Ajustes' }).click();
    await offline.waitForTimeout(150);
    found.push(...(await problems(offline, 'Modo offline, ajustes')));
    await offline.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await offline.evaluate(() => window.__online(false));
    await offline.locator('.link', { hasText: 'Aparato apagado' }).waitFor();
    found.push(...(await problems(offline, 'Modo offline, sin el hub')));
    expect([...new Set(found)]).toEqual([]);
  }, 60_000);

it('fits the narrowest screen, which is also a page zoomed to 400 %', async () => {
  w.seed();
  const page = await open({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await linked(page);
  for (const name of ['Control', 'Acceso', 'Aparatos']) {
    await page.getByRole('button', { name, exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0);
  }
});

it('comes back by itself when the network does', async () => {
  w.seed();
  const page = await open(PHONE, { block: 'allow' });
  await linked(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await until(() => page.evaluate(() => navigator.serviceWorker.controller !== null));
  await page.context().setOffline(true);
  await page.reload();
  await page.getByText('Sin conexión').first().waitFor();
  await shot(page, 'sin-conexion-phone');
  await page.context().setOffline(false);
  await linked(page);
});
