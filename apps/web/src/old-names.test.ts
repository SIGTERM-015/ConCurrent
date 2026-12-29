import { afterEach, expect, it, vi } from 'vitest';

/** The page as it opens at this address, with this in its browser. `go` is somebody who opens another address in it. */
async function page(address: string, saved: Record<string, string> = {}) {
  vi.resetModules();
  const kept = new Map(Object.entries(saved));
  const location = { pathname: '/', search: '', hash: '' };
  const to = (next: string) => {
    const { pathname, search, hash } = new URL(next, 'https://a.example');
    Object.assign(location, { pathname, search, hash });
  };
  to(address);
  let changed = () => {};
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', { state: null, replaceState: (_: unknown, __: string, next: string) => to(next) });
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) });
  vi.stubGlobal('addEventListener', (_: string, listener: () => void) => (changed = listener));
  await import('./old-names');
  const at = () => location.pathname + location.search + location.hash;
  return { at, kept: () => Object.fromEntries(kept), go: (next: string) => (to(next), changed(), at()) };
}
afterEach(() => vi.unstubAllGlobals());

it.each([
  ['/#/acceso', '/#/access'],
  ['/#aparatos', '/#/devices'],
  ['/#/Acceso', '/#/access'],
  ['/#/acceso/persona/user_1/generales/s1', '/#/access/person/user_1/general/s1'],
  ['/#/acceso/enlace/0a1b2c/d1', '/#/access/link/0a1b2c/d1'],
  ['/#/acceso/invitar/permisos/aparatos', '/#/access/invite/permissions/devices'],
  ['/#/acceso/vibrar', '/#/access/vibrate'],
  ['/#/acceso/persona/webhook%3Ah1/avisar', '/#/access/person/webhook%3Ah1/tell'],
  ['/#/aparatos/anadir/openshock/servidor/cuenta', '/#/devices/add/openshock/server/account'],
  ['/#/aparatos/anadir/invitacion', '/#/devices/add/invitation'],
  ['/#/aparatos/d1/conexion/anadir/wifi/nombre', '/#/devices/d1/connection/add/wifi/name'],
  ['/#/aparatos/d1/avanzado/clave', '/#/devices/d1/advanced/key'],
  ['/#/aparatos/pulsera/k1', '/#/devices/band/k1'],
  ['/#/aparatos/d1/conexion/emparejar', '/#/devices/d1/connection/pair'],
  ['/#/acceso/programa/p1/d1', '/#/access/program/p1/d1'],
  ['/#/acceso/integraciones', '/#/access/integrations'],
  ['/#/acceso/clave/nombre', '/#/access/key/name'],
  ['/#/control/historial', '/#/control/history'],
  ['/?boton', '/?button'],
])('takes %s to %s', async (from, to) => {
  expect((await page(from)).at()).toBe(to);
  // Also with the page open.
  if (from.startsWith('/#')) expect((await page('/')).go(from)).toBe(to);
});

it.each(['/', '/#/', '/?demo', '/#/devices/d1/connection', '/#/access/person/acceso', '/#/factor-one', '/g/AAAA-BBBB-CCCC', '/?widget=7&state=boton', '/?android=1&app=nightly'])('leaves %s alone', async (address) => {
  expect((await page(address)).at()).toBe(address);
});

it('moves what was saved, once, with the names inside', async () => {
  const how = { touch: 'corazon', rhythm: 'escalones', rule: 'late', game: 'adivina', low: 5, warn: null };
  const { kept } = await page('/', { 'concurrent-tema': 'dark', 'concurrent-idioma': 'es', 'concurrent-aparatos': '["d1"]', 'concurrent-vias': '{}', 'concurrent-pulseras': '[]', 'concurrent-toque': JSON.stringify(how), 'concurrent-sky': 'aurora' });
  const { 'concurrent-touch': touch, ...rest } = kept();
  expect(rest).toEqual({ 'concurrent-theme': 'dark', 'concurrent-language': 'es', 'concurrent-devices': '["d1"]', 'concurrent-ways': '{}', 'concurrent-bands': '[]', 'concurrent-sky': 'aurora' });
  expect(JSON.parse(touch!)).toEqual({ touch: 'heart', rhythm: 'steps', rule: 'beats', game: 'guess', low: 5, warn: null });
});

it('keeps what was chosen under the new name, and survives what is not ours', async () => {
  expect((await page('/', { 'concurrent-tema': 'dark', 'concurrent-theme': 'light' })).kept()).toEqual({ 'concurrent-theme': 'light' });
  expect((await page('/', { 'concurrent-toque': '{', 'concurrent-vias': '{}' })).kept()).toMatchObject({ 'concurrent-ways': '{}' });
});
