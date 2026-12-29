import { expect, it } from 'vitest';
import { open, w } from './harness.mjs';

const old = (saved) => `if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); for (const [key, value] of Object.entries(${JSON.stringify(saved)})) localStorage.setItem(key, value); }`;

it('opens the addresses from before, also with the page there, and the settings from before still count', async () => {
  const { device } = w.seed();
  const cuff = { ...device, id: 'cuff', name: 'Banda' };
  w.devices.push(cuff);
  w.connections[0].deviceIds.push(cuff.id);
  const init = old({ 'concurrent-idioma': 'en', 'concurrent-tema': 'dark', 'concurrent-aparatos': '["cuff"]', 'concurrent-toque': JSON.stringify({ touch: 'ritmo', rhythm: 'latido' }) });
  const page = await open(undefined, { path: '/#/aparatos/cuff/conexion', init });
  await page.getByRole('heading', { name: 'Connection', level: 1 }).waitFor();
  expect(new URL(page.url()).hash).toBe('#/devices/cuff/connection');
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');

  await page.evaluate(() => (location.hash = '#/acceso'));
  await page.getByRole('heading', { name: 'Access', level: 1 }).waitFor();
  await page.goto(`${w.origin}/#/`);
  await page.locator('.link', { hasText: 'Worn' }).waitFor();
  expect(await page.locator('#who').innerText()).toContain('Banda');
  for (const name of ['Rhythm', 'Heartbeat']) expect(await page.getByRole('button', { name, exact: true }).getAttribute('aria-pressed')).toBe('true');
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual(['concurrent-devices', 'concurrent-language', 'concurrent-theme', 'concurrent-touch']);
});

it('opens the page of the iPhone button from its old address', async () => {
  w.seed();
  const page = await open(undefined, { path: '/?boton' });
  await page.getByRole('button', { name: 'Crear botón' }).waitFor();
  expect(new URL(page.url()).search).toBe('?button');
});
