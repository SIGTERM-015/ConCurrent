import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, shot, until, fits } from './harness.mjs';

const path = '/oauth/authorize?client_id=x&state=abc';
const asks = (more) => ({ name: 'Luces del salón', returnsTo: 'lights.example', modes: ['vibrate', 'sound'], problem: null, back: 'https://lights.example/cb?error=access_denied', ...more });
const answers = () => w.hits('POST', /\/oauth\/request$/).map((r) => r.body);
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
async function accessible(page) {
  await page.evaluate(axe);
  const found = await page.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }));
  expect(found.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target}`))).toEqual([]);
  await fits(page);
}
/** A second device of the same person. */
const another = () => w.devices.push({ ...w.devices[0], id: 'other', name: 'Banda' });

for (const [size, options] of [
  ['phone', PHONE],
  ['desktop', DESKTOP],
  ['phone-dark', { ...PHONE, colorScheme: 'dark' }],
  ['desktop-dark', { ...DESKTOP, colorScheme: 'dark' }],
])
  it(`shows who asks and what for, and gives what the person chooses (${size})`, async () => {
    const { device } = w.seed();
    another();
    w.asks = asks();
    const page = await open(options, { path });
    await page.getByRole('heading', { name: 'Luces del salón quiere usar tu aparato' }).waitFor();
    await page.getByText('Al terminar vuelves a lights.example.').waitFor();
    const yes = page.getByRole('button', { name: 'Autorizar', exact: true });
    // With several devices none is chosen for them.
    expect(await yes.isDisabled()).toBe(true);
    expect([await page.getByLabel('Vibración').isChecked(), await page.getByLabel('Sonido').isChecked()]).toEqual([true, true]);
    expect(await page.getByLabel('Electro').count()).toBe(0);
    await page.getByLabel('Collar').check();
    await page.getByLabel('Sonido').uncheck();
    await page.getByLabel(/^Máximo/).fill('35');
    await page.getByText('Vibración, hasta 35 %.').waitFor();
    await accessible(page);
    await shot(page, `authorize-${size}`);
    await yes.click();
    await page.waitForURL(/\/app\?code=cc_1&state=abc$/);
    expect(answers()).toEqual([{ devices: [device.id], grant: { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 35, maxDuration: 10, cooldown: 0, games: false, webhooks: false } }]);
  });

it('without limits still gives only the modes that were asked for', async () => {
  w.seed();
  w.asks = asks({ returnsTo: null });
  const page = await open(PHONE, { path });
  await page.getByText('Al terminar vuelves a un programa en este equipo.').waitFor();
  await page.getByLabel('Sin límites').check();
  await page.getByRole('button', { name: 'Autorizar', exact: true }).tap();
  await until(() => answers().length);
  expect(answers()[0].grant).toMatchObject({ vibrate: true, sound: true, shock: false, games: false, maxIntensity: 100, maxDuration: null });
});

it('says what is wrong instead of asking, and the way back says no', async () => {
  w.seed();
  w.asks = asks();
  const page = await open(PHONE, { path });
  expect(await page.getByRole('link', { name: 'No autorizar' }).getAttribute('href')).toBe('https://lights.example/cb?error=access_denied');
  w.asks = asks({ problem: 'invalid_scope' });
  await page.reload();
  await page.getByText('La integración ha pedido el acceso mal (invalid_scope).').waitFor();
  expect(await page.getByRole('button', { name: 'Autorizar', exact: true }).count()).toBe(0);
  w.asks = null;
  await page.reload();
  await page.getByText('ConCurrent no conoce esta integración.').waitFor();
  await shot(page, 'authorize-unknown-phone');
  expect(answers()).toEqual([]);
});

it('asks someone who is not signed in to do it first, at the same address', async () => {
  w.asks = asks();
  const page = await open(PHONE, { user: null, path });
  await page.getByText('Después eliges qué puede hacer la integración.').waitFor();
  await shot(page, 'authorize-sign-in-phone');
  expect(page.url()).toBe(w.origin + path);
});
