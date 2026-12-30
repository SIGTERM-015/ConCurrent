import { expect, it } from 'vitest';
import { cableRequest, type CableRequest } from '../control/asked';
import { cableIntent, clash } from './Cable';

const search = '?cable=nonce-of-the-cable&hub=Next&shockers=420,421&phone=Pixel%209';
const request: CableRequest = { state: 'nonce-of-the-cable', hub: { firmware: 'pishock', name: 'Next', shockers: [420, 421] }, phone: 'Pixel 9', nightly: false };

it('opens only for a hub with shockers and its nonce', () => {
  expect(cableRequest(search)).toEqual(request);
  expect(cableRequest(search + '&app=nightly')).toEqual({ ...request, nightly: true });
  expect(cableRequest('?cable=nonce-of-the-cable&shockers=420,420')).toEqual({ ...request, hub: { firmware: 'pishock', name: 'Hub', shockers: [420] }, phone: 'Móvil' });
  expect(cableRequest('?cable=short&hub=Next&shockers=420')).toBe(null);
  expect(cableRequest('?cable=nonce-of-the-cable&hub=Next&shockers=')).toBe(null);
  expect(cableRequest('?cable=nonce-of-the-cable&hub=Next&shockers=420;end')).toBe(null);
  expect(cableRequest('')).toBe(null);
});

it('opens for a hub with OpenShock without its shockers, which it does not know', () => {
  expect(cableRequest('?cable=nonce-of-the-cable&hub=Next&firmware=openshock&phone=Pixel%209')).toEqual({ ...request, hub: { firmware: 'openshock', name: 'Next' } });
  expect(cableRequest('?cable=short&hub=Next&firmware=openshock')).toBe(null);
});

it('hands the keys back to the app that asked', () => {
  expect(cableIntent({ ...request, nightly: true }, 'https://a.example', [{ device: 'd', shocker: 420, key: 'ck_secret' }])).toBe(
    'intent://cable#Intent;scheme=concurrent;package=app.concurrent.android.nightly;S.state=nonce-of-the-cable;S.server=https%3A%2F%2Fa.example;' +
      'S.language=es;S.theme=auto;S.vision=normal;S.keys=%5B%7B%22device%22%3A%22d%22%2C%22shocker%22%3A420%2C%22key%22%3A%22ck_secret%22%7D%5D;end',
  );
});

it('does not hand over what the app would ignore as a whole', () => {
  const pair = (device: string, shocker: number) => ({ device, shocker, model: 'caixianlin' as const });
  expect(clash([pair('a', 1), pair('b', 2)])).toBe(null);
  expect(clash([pair('a', 1), pair('b', 1)])).toBe('Dos aparatos tienen el mismo número.');
  expect(clash([pair('a', 1), { ...pair('b', 1), model: 'petrainer' }])).toBe(null);
  for (const wrong of [65_536, -1, 1.5, NaN]) expect(clash([pair('a', wrong)])).toBe('Ese número no es válido.');
  // The numbers of PiShock are longer.
  expect(clash([{ shocker: 1_234_567 }])).toBe(null);
  expect(clash(Array.from({ length: 17 }, (_, i) => pair(`d${i}`, i)))).toBe('16 aparatos como mucho.');
});
