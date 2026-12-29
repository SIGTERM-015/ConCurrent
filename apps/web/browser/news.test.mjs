import { expect, it } from 'vitest';
import { DESKTOP, fits, linked, open, PHONE, shot, w } from './harness.mjs';

const one = (es, en, text = 'Elige por dónde va cada aparato. Si una vía falla, sigue por la otra.') => ({ es: { title: es, text }, en: { title: en, text: 'Choose the way to each device. If one fails, the other takes over.' } });
const NEWS = [
  { version: '0.2.0-nightly.2', on: '2026-12-29', news: [one('USB o Wi-Fi', 'USB or Wi-Fi'), one('Claves de API anuladas', 'API keys revoked', 'Las anteriores ya no funcionan. Créalas otra vez en Acceso, en Integraciones.')] },
  { version: '0.2.0-nightly.1', on: '2026-12-20', news: [one('Colores para daltonismo', 'Colours for colour blind people')] },
];
const account = (page, name = 'Tu cuenta') => page.getByRole('button', { name, exact: true });
const row = (page) => page.getByRole('link', { name: 'Novedades', exact: true });

for (const [size, options] of [['phone', PHONE], ['320-dark', { ...PHONE, viewport: { width: 320, height: 568 }, colorScheme: 'dark' }], ['desktop', DESKTOP]])
  it(`marks what is new until it is seen (${size})`, async () => {
    w.seed();
    w.news = NEWS;
    const page = await open(options);
    await linked(page);
    await account(page, 'Tu cuenta, hay novedades').click();
    await row(page).scrollIntoViewIfNeeded();
    await shot(page, `news-account-${size}`);
    await row(page).click();
    await page.getByRole('heading', { name: 'Novedades', level: 1 }).waitFor();
    // The title comes just after the heading.
    await expect.poll(() => page.title()).toBe('Novedades · ConCurrent');
    expect([new URL(page.url()).hash, await row(page).count()]).toEqual(['#/account/news', 0]);
    expect(await page.locator('main h2').allInnerTexts()).toHaveLength(2);
    expect(await page.locator('main strong').allInnerTexts()).toEqual(['USB o Wi-Fi', 'Claves de API anuladas', 'Colores para daltonismo']);
    await fits(page);
    await shot(page, `news-${size}`);
    await page.getByRole('link', { name: 'Tu cuenta' }).click();
    await row(page).waitFor();
    await account(page).waitFor();
    await page.reload();
    await row(page).waitFor();
    await account(page).waitFor();
  });

it('has nothing new for whoever begins, and no such row in a build that is no release', async () => {
  w.news = NEWS;
  const page = await open();
  await page.getByRole('link', { name: 'Añadir' }).waitFor();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('concurrent-news'))).toBe('0.2.0-nightly.2');
  await account(page).waitFor();
  w.news = null;
  await page.reload();
  await account(page).click();
  await page.getByRole('group', { name: 'Idioma' }).waitFor();
  expect(await row(page).count()).toBe(0);
});
