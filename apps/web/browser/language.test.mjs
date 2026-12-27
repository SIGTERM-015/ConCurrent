import { expect, it } from 'vitest';
import { PHONE, linked, open, shot, w } from './harness.mjs';

const ENGLISH = { locale: 'en-GB' };
const grant = { view: true, vibrate: true, sound: true, shock: false, maxIntensity: 40, maxDuration: 5, cooldown: 0, games: true, webhooks: false };
const connected = (page) => page.locator('.link', { hasText: 'Worn' }).waitFor();
/** Letters and words that only the Spanish texts have, in what is read and in what is said aloud. */
const spanish = (page) =>
  page.evaluate(() => {
    const said = [...document.querySelectorAll('[aria-label], [placeholder], [aria-valuetext]')].flatMap((el) => ['aria-label', 'placeholder', 'aria-valuetext'].map((name) => el.getAttribute(name) ?? ''));
    const lines = [...document.body.innerText.split('\n'), ...said].map((line) => line.replace('Español', ''));
    return lines.filter((line) => /[áéíóúñ¿¡«»]|\b(de|el|la|los|las|que|con|sin|para|por|una?|tu|su|en|hasta|desde|nivel|toca|aparatos?)\b| %/i.test(line));
  });

it('has every screen in English', async () => {
  const { space, device } = w.seed();
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: grant } });
  const page = await open({ ...PHONE, ...ENGLISH });
  await connected(page);
  expect(await page.locator('html').getAttribute('lang')).toBe('en');
  const found = {};
  const look = async (where, act) => {
    await act?.();
    await page.waitForTimeout(100);
    await shot(page, `en-${where}`);
    for (const line of await spanish(page)) (found[where] ??= []).push(line);
  };
  const button = (name) => page.getByRole('button', { name, exact: true }).first();
  const close = () => button('Close').click();
  await look('control');
  await look('shock', () => button('Shock').click());
  for (const touch of ['Rings', 'Tap', 'Random', 'Rhythm', 'Games']) await look(touch, () => button(touch).click());
  await look('guess', () => button('Guess').click());
  await look('answer', async () => {
    await page.locator('.touch').click();
    await page.getByRole('group', { name: 'Your answer' }).waitFor();
  });
  await look('account', () => button('Your account').click());
  await close();
  await look('worn', () => page.locator('button.link').click());
  await look('paused', () => page.getByRole('button', { name: /^Pause 10 min/ }).click());
  await look('paused-sheet', () => page.locator('button.link').click());
  await look('not-worn', () => page.getByRole('button', { name: /^Take it off/ }).click());
  await button("I'm wearing it").click();
  await connected(page);
  await look('access', () => button('Access').click());
  await look('person', () => page.getByRole('button', { name: /Vera/ }).first().click());
  await look('limits', () => page.getByText('More settings').click());
  await close();
  await look('invite', () => page.getByRole('button', { name: '+ Invite' }).click());
  await close();
  await look('advanced', () => page.getByText('Advanced').click());
  await look('key', () => page.getByRole('button', { name: '+ Create key' }).click());
  await close();
  await look('devices', () => button('Devices').click());
  await look('device', () => page.locator('.side .row').first().click());
  await close();
  await look('new', () => button('Add a device').click());
  await look('button', () => page.goto(w.origin + '/?boton'));
  const nobody = await open({ ...PHONE, ...ENGLISH }, { user: 'leo' });
  await nobody.getByText('What will you control?').waitFor();
  found.welcome = await spanish(nobody);
  await shot(nobody, 'en-welcome');
  const out = await open({ ...PHONE, ...ENGLISH }, { user: null });
  await out.getByRole('heading', { name: 'Sign in' }).waitFor();
  // The form is Clerk's, and here a stand-in.
  found.signin = (await spanish(out)).filter((line) => line !== 'Formulario de Clerk');
  await shot(out, 'en-signin');
  expect(found).toEqual({ welcome: [], signin: [] });
}, 60_000);

it('changes with one tap in the account, and stays', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await shot(page, 'cuenta-idioma-phone');
  await page.getByRole('button', { name: 'English' }).tap();
  await connected(page);
  await page.reload();
  await connected(page);
  await page.getByRole('button', { name: 'Your account' }).tap();
  await page.getByRole('button', { name: 'Español' }).tap();
  await linked(page);
});

it('fits the narrowest screen in English', async () => {
  w.seed();
  const page = await open({ ...ENGLISH, viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await connected(page);
  for (const name of ['Control', 'Access', 'Devices']) {
    await page.getByRole('button', { name, exact: true }).tap();
    await shot(page, `en-320-${name}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0);
  }
});
