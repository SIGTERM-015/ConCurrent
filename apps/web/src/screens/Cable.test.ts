import { expect, it } from 'vitest';
import { cableIntent, cableRequest } from './Cable';

const search = '?cable=nonce-of-the-cable&hub=Next&shockers=420,421&phone=Pixel%209';
const request = { state: 'nonce-of-the-cable', hub: 'Next', shockers: [420, 421], phone: 'Pixel 9', nightly: false };

it('opens only for a hub with shockers and its nonce', () => {
  expect(cableRequest(search)).toEqual(request);
  expect(cableRequest(search + '&app=nightly')).toEqual({ ...request, nightly: true });
  expect(cableRequest('?cable=nonce-of-the-cable&shockers=420,420')).toEqual({ ...request, hub: 'Hub', shockers: [420], phone: 'Móvil' });
  expect(cableRequest('?cable=short&hub=Next&shockers=420')).toBe(null);
  expect(cableRequest('?cable=nonce-of-the-cable&hub=Next&shockers=')).toBe(null);
  expect(cableRequest('?cable=nonce-of-the-cable&hub=Next&shockers=420;end')).toBe(null);
  expect(cableRequest('')).toBe(null);
});

it('hands the keys back to the app that asked', () => {
  expect(cableIntent({ ...request, nightly: true }, 'https://a.example', [{ device: 'd', shocker: 420, key: 'ck_secret' }])).toBe(
    'intent://cable#Intent;scheme=concurrent;package=app.concurrent.android.nightly;S.state=nonce-of-the-cable;S.server=https%3A%2F%2Fa.example;' +
      'S.language=es;S.theme=auto;S.keys=%5B%7B%22device%22%3A%22d%22%2C%22shocker%22%3A420%2C%22key%22%3A%22ck_secret%22%7D%5D;end',
  );
});
