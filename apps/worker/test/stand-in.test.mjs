import { afterAll, beforeAll, expect, it } from 'vitest';
import { startServer } from '../../web/browser/server.mjs';
import { grant, setup, token } from './faults.mjs';
import { base } from './worker.mjs';

// The browser tests of the web app run against a stand-in of this server. The same requests go to both here, one after the
// other, and both have to say the same: the status, and all that is in the answer but ids, times and secrets.
const b = setup();
let standIn;
beforeAll(async () => void (standIn = await startServer(0)));
afterAll(() => standIn?.close());

const PAST = '2020-01-01T00:00:00.000Z';
const vibrate = { mode: 'vibrate', intensity: 80, durationMs: 300 };
const cable = { name: 'Pixel', cable: { shocker: 1001 } };
const LIMIT = 'PUT /spaces/{space}/members/vera/grant';
const ON_COLLAR = '/devices/{collar}/grants/vera';
const ON_BAND = '/devices/{band}/grants/vera';
/** Who asks, what for, the body, and the name that the id in the answer has in the ones that come next. Its code, if it has one, is `{<name>Code}`. */
const REQUESTS = [
  // An owner with two devices
  ['ada', 'GET /me'],
  ['ada', 'POST /spaces', { name: 'Casa' }, 'space'],
  ['ada', 'POST /spaces/{space}/devices', { name: 'Collar', kind: 'pishock' }, 'collar'],
  ['ada', 'POST /spaces/{space}/devices', { name: 'Banda', kind: 'openshock' }, 'band'],
  ['ada', 'PATCH /spaces/{space}/members/ada', { name: 'Ada' }],
  ['ada', 'GET /me'],
  ['ada', 'GET /devices/{collar}'],
  ['ada', 'GET /devices'],
  // Somebody with a link, on two levels
  ['ada', 'POST /spaces/{space}/invitations', { kind: 'member', name: 'Vera', devices: ['{collar}', '{band}'], grant, own: { '{band}': { ...grant, maxIntensity: 10 } } }, 'link'],
  ['ada', 'GET /spaces/{space}/invitations'],
  ['nobody', 'GET /invitations/{linkCode}'],
  ['ada', 'POST /invitations/{linkCode}/accept'],
  ['vera', 'POST /invitations/{linkCode}/accept'],
  ['vera', 'POST /invitations/{linkCode}/accept'],
  ['leo', 'POST /invitations/{linkCode}/accept'],
  ['nobody', 'GET /invitations/{linkCode}'],
  ['ada', 'DELETE /spaces/{space}/invitations/{link}'],
  ['ada', 'PATCH /spaces/{space}/invitations/{link}', { paused: true }],
  ['ada', 'GET /spaces/{space}/invitations'],
  ['ada', 'GET /spaces/{space}/people'],
  ['vera', 'GET /me'],
  ['vera', 'GET /devices'],
  // What each person may do
  ['ada', LIMIT, { ...grant, maxIntensity: 50 }],
  ['ada', 'PATCH ' + ON_COLLAR, { paused: true }],
  ['ada', LIMIT, { ...grant, maxIntensity: 60 }],
  ['vera', 'GET /devices'],
  ['vera', 'POST /devices/{collar}/commands', vibrate],
  ['ada', 'PATCH ' + ON_COLLAR, { paused: false }],
  ['vera', 'POST /devices/{collar}/commands', vibrate],
  ['vera', 'POST /devices/{collar}/stop'],
  ['vera', 'POST /devices/{collar}/commands', { ...vibrate, mode: 'shock' }],
  ['ada', 'PUT ' + ON_COLLAR, { ...grant, maxIntensity: 5 }],
  ['ada', 'GET /spaces/{space}/people'],
  ['ada', 'PATCH ' + ON_COLLAR, { own: false }],
  ['ada', 'GET /spaces/{space}/people'],
  ['ada', 'PUT ' + ON_COLLAR, { ...grant, expiresAt: PAST }],
  ['vera', 'GET /devices'],
  ['vera', 'GET /devices/{collar}'],
  ['vera', 'POST /devices/{collar}/commands', vibrate],
  ['vera', 'GET /devices/{collar}/keys'],
  ['ada', 'PUT ' + ON_COLLAR, { ...grant, view: false }],
  ['vera', 'GET /devices'],
  ['vera', 'GET /devices/{collar}'],
  ['vera', 'GET /devices/{collar}/keys'],
  ['vera', 'GET /devices/{collar}/integrations'],
  ['vera', 'POST /devices/{collar}/stop'],
  ['ada', 'PATCH ' + ON_COLLAR, { own: false }],
  // One person, on every device at once
  ['ada', 'PATCH ' + ON_BAND, { paused: true }],
  ['ada', 'PATCH /people/vera', { paused: true }],
  ['ada', 'GET /spaces/{space}/people'],
  ['vera', 'GET /devices'],
  ['vera', 'POST /devices/{collar}/commands', vibrate],
  ['ada', LIMIT, { ...grant, maxIntensity: 40 }],
  ['ada', 'PUT ' + ON_COLLAR, { ...grant, maxIntensity: 45, paused: true }],
  ['ada', 'GET /spaces/{space}/people'],
  ['ada', 'PATCH /people/vera', { paused: false }],
  ['ada', 'GET /spaces/{space}/people'],
  ['ada', 'PATCH /people/vera', { paused: true }],
  ['ada', 'PATCH ' + ON_BAND, { paused: false }],
  ['ada', 'GET /spaces/{space}/people'],
  ['ada', 'PATCH ' + ON_BAND, { paused: true }],
  ['ada', 'PATCH /people/vera', { paused: false }],
  ['ada', 'GET /spaces/{space}/people'],
  ['vera', 'PATCH /people/vera', { paused: false }],
  ['vera', 'PATCH /people/ada', { paused: true }],
  ['ada', 'PATCH /people/ada', { paused: true }],
  ['ada', 'PATCH /people/nobody', { paused: true }],
  ['ada', 'PATCH ' + ON_COLLAR, { own: false }],
  ['ada', LIMIT, { ...grant, maxIntensity: 60 }],
  ['ada', 'PUT /spaces/{space}/members/ada/grant', grant],
  ['ada', 'PUT /spaces/{space}/members/nobody/grant', grant],
  ['ada', 'PUT /devices/{collar}/grants/nobody', grant],
  ['ada', 'PATCH /devices/{collar}/grants/nobody', { paused: true }],
  ['ada', 'PATCH /spaces/{space}/members/nobody', { name: 'Nadie' }],
  ['ada', 'DELETE /spaces/{space}/members/nobody'],
  ['ada', 'DELETE /spaces/{space}/members/ada'],
  // What is only for the owner
  ['vera', 'PATCH /devices/{collar}', { worn: false }],
  ['vera', 'DELETE /devices/{collar}'],
  ['vera', 'GET /devices/{collar}/history'],
  ['vera', 'GET /spaces/{space}/people'],
  ['vera', 'PUT ' + ON_COLLAR, grant],
  ['vera', 'POST /devices/{collar}/keys', cable],
  ['leo', 'GET /devices/{collar}'],
  ['leo', 'GET /devices'],
  // Worn, paused, and the vibration before a shock
  ['ada', 'PATCH /devices/{collar}', { worn: false }],
  ['ada', 'POST /devices/{collar}/commands', vibrate],
  ['vera', 'POST /devices/{collar}/commands', vibrate],
  ['ada', 'POST /devices/{collar}/stop'],
  ['ada', 'PATCH /spaces/{space}/worn', { on: ['{collar}'], off: ['{band}'] }],
  ['ada', 'PATCH /spaces/{space}/worn', { on: ['{collar}'], off: ['nothing'] }],
  ['ada', 'PATCH /devices/{collar}', { pausedUntil: '2099-01-01T00:00:00.000Z' }],
  ['vera', 'GET /devices/{collar}'],
  ['vera', 'POST /devices/{collar}/commands', vibrate],
  ['ada', 'PATCH /devices/{collar}', { worn: false }],
  ['ada', 'PATCH /devices/{collar}', { worn: true, warn: 60 }],
  ['ada', 'PATCH /me', { warn: 600 }],
  ['vera', 'GET /me'],
  ['vera', 'GET /devices'],
  ['ada', 'PATCH /devices/{collar}', { ownWarn: false }],
  ['ada', 'PATCH /me', { warn: null }],
  ['ada', 'GET /devices'],
  // Told when somebody puts it on
  ['vera', 'PUT /devices/{collar}/told', { takes: true }],
  ['ada', 'PUT /devices/{collar}/told/vera'],
  ['vera', 'PUT /devices/{collar}/told', { takes: false }],
  ['vera', 'GET /devices/{collar}'],
  ['ada', 'PUT /devices/{collar}/told/vera'],
  ['ada', 'GET /spaces/{space}/people'],
  ['ada', 'PUT /devices/{collar}/told/nobody'],
  // A public link and a key
  ['ada', 'POST /spaces/{space}/invitations', { kind: 'guest', devices: ['{collar}'], grant }, 'open'],
  ['{openCode}', 'GET /me'],
  ['{openCode}', 'GET /devices'],
  ['{openCode}', 'POST /devices/{collar}/commands', vibrate],
  ['{openCode}', 'GET /devices/{band}'],
  ['{openCode}', 'GET /devices/{collar}/keys'],
  ['{openCode}', 'PATCH /people/vera', { paused: true }],
  ['ada', 'PATCH /spaces/{space}/invitations/{open}', { paused: true }],
  ['{openCode}', 'GET /devices'],
  ['ada', 'PUT /spaces/{space}/invitations/{open}', { grant: { ...grant, maxIntensity: 15 } }],
  ['ada', 'PUT /spaces/{space}/invitations/{open}', { grant: { ...grant, expiresAt: PAST } }],
  ['vera', 'POST /invitations/{openCode}/accept'],
  ['ada', 'DELETE /spaces/{space}/invitations/{open}'],
  ['ada', 'DELETE /spaces/{space}/invitations/{open}'],
  ['ada', 'DELETE /spaces/{space}/invitations/nothing'],
  ['{openCode}', 'GET /me'],
  ['nobody', 'GET /invitations/{openCode}'],
  ['ada', 'POST /spaces/{space}/invitations', { kind: 'guest', devices: ['{collar}'], grant: { ...grant, expiresAt: PAST } }],
  ['ada', 'POST /spaces/{space}/invitations', { kind: 'guest', devices: ['nothing'], grant }],
  ['ada', 'POST /spaces/{space}/invitations', { kind: 'key', devices: ['{collar}'], grant }, 'key'],
  ['nobody', 'GET /invitations/{keyCode}'],
  ['vera', 'POST /invitations/{keyCode}/accept'],
  // Buttons, and the hub on a cable
  ['vera', 'POST /devices/{collar}/keys', { name: 'Widget', shot: { mode: 'vibrate', intensity: 20, durationMs: 500 } }, 'widget'],
  ['vera', 'POST /devices/{collar}/keys', { name: 'Widget', shot: { mode: 'shock', intensity: 20, durationMs: 500 } }],
  ['ada', 'POST /devices/{collar}/keys', cable, 'phone'],
  ['ada', 'POST /devices/{collar}/keys', { ...cable, id: '{phone}' }],
  ['ada', 'POST /devices/{collar}/keys/{phone}/secret'],
  ['vera', 'POST /devices/{collar}/keys/{phone}/secret'],
  ['ada', 'POST /devices/{collar}/keys/{widget}/secret'],
  ['ada', 'POST /devices/{collar}/keys', { name: 'Widget', shot: null, widget: true }, 'mine'],
  ['ada', 'POST /devices/{collar}/keys', { name: 'Phone', notice: { push: 'https://fcm.googleapis.com/fcm/send/one' } }],
  ['ada', 'POST /devices/{collar}/keys', { name: 'Phone again', notice: { push: 'https://fcm.googleapis.com/fcm/send/one' } }, 'bell'],
  ['ada', 'GET /devices/{collar}/keys'],
  ['vera', 'GET /devices/{collar}/keys'],
  ['ada', 'DELETE /devices/{collar}/keys/{mine}'],
  ['ada', 'DELETE /devices/{collar}/keys/{bell}'],
  ['ada', 'GET /devices/{collar}'],
  ['ada', 'POST /devices/{collar}/commands', vibrate],
  ['vera', 'DELETE /devices/{collar}/keys/{phone}'],
  ['ada', 'DELETE /devices/{collar}/keys/{widget}'],
  ['ada', 'PATCH /devices/{collar}', { kind: 'openshock' }],
  ['ada', 'GET /devices/{collar}/keys'],
  ['ada', 'PATCH /devices/{collar}', { kind: 'pishock' }],
  ['ada', 'PUT /devices/{band}/radio', { shocker: 7, model: 'petrainer' }],
  ['ada', 'POST /devices/{band}/keys', { name: 'Pixel', cable: { shocker: 7, model: 'petrainer' } }, 'phone'],
  ['ada', 'PUT /devices/{band}/radio', { shocker: 8, model: 'caixianlin' }],
  ['ada', 'GET /devices/{band}/radio'],
  ['ada', 'GET /devices/{collar}/radio'],
  ['ada', 'DELETE /devices/{band}/keys/{phone}'],
  // An account
  ['ada', 'POST /spaces/{space}/connections', { label: 'Casa', account: { kind: 'pishock', username: 'ada', apiKey: 'key' } }, 'account'],
  ['ada', 'GET /spaces/{space}/connections'],
  ['ada', 'GET /spaces/{space}/connections/nothing/shockers'],
  ['ada', 'PUT /devices/{collar}/link', { connectionId: 'nothing', remoteId: 'shocker:1001' }],
  ['ada', 'PUT /devices/{collar}/link', { connectionId: '{account}', remoteId: 'shocker:1001' }],
  ['ada', 'GET /spaces/{space}/connections'],
  ['ada', 'PATCH /devices/{collar}', { kind: 'openshock' }],
  ['ada', 'POST /devices/{collar}/keys', { name: 'Pixel', cable: { shocker: 5 } }],
  ['ada', 'POST /devices/{collar}/keys', cable, 'phone'],
  ['ada', 'GET /devices/{collar}'],
  ['ada', 'DELETE /devices/{collar}/link'],
  ['ada', 'DELETE /spaces/{space}/connections/{account}'],
  ['ada', 'DELETE /spaces/{space}/connections/{account}'],
  // A hub that has this server as its own. The page chooses its id
  ['ada', 'PUT /spaces/{space}/hubs/not-an-id', { name: 'Next' }],
  ['ada', 'PUT /spaces/{space}/hubs/11111111-2222-4333-8444-555555555555', { name: 'Next' }, 'hub'],
  ['ada', 'GET /spaces/{space}/hubs/{hub}'],
  ['ada', 'GET /spaces/{space}/hubs/11111111-2222-4333-8444-666666666666'],
  ['vera', 'PUT /spaces/{space}/hubs/{hub}', { name: 'Next' }],
  ['vera', 'GET /spaces/{space}/hubs/{hub}'],
  ['ada', 'GET /spaces/{space}/connections'],
  ['ada', 'GET /spaces/{space}/connections/{hub}/shockers'],
  ['ada', 'PUT /devices/{band}/radio', { shocker: 7, model: 'petrainer' }],
  ['ada', 'POST /devices/{band}/keys', { name: 'Pixel', cable: { shocker: 7, model: 'petrainer' } }, 'phone'],
  ['ada', 'PUT /devices/{collar}/link', { connectionId: '{hub}', remoteId: 'shocker:1001' }],
  ['ada', 'PUT /devices/{band}/link', { connectionId: '{hub}', remoteId: '11111111-2222-4333-8444-555555555555' }],
  ['ada', 'PUT /devices/{band}/link', { connectionId: '{hub}', remoteId: 'radio:caixianlin:7' }],
  ['ada', 'GET /devices/{band}'],
  ['vera', 'GET /devices/{band}'],
  ['ada', 'GET /devices/{band}/radio'],
  ['ada', 'GET /devices/{band}/keys'],
  ['ada', 'PUT /devices/{band}/radio', { shocker: 8, model: 'd80' }],
  ['ada', 'PUT /devices/{band}/radio', { shocker: 8, model: 'petrainer998dr' }],
  ['ada', 'GET /devices/{band}/radio'],
  ['ada', 'POST /devices/{band}/keys', { name: 'Chrome', cable: { shocker: 7, model: 'petrainer998dr' } }],
  ['ada', 'PATCH /devices/{band}', { kind: 'pishock' }],
  ['ada', 'PUT /devices/{band}/link', { connectionId: '{hub}', remoteId: 'radio:caixianlin:9' }],
  ['ada', 'GET /devices/{band}/keys'],
  ['ada', 'POST /devices/{band}/commands', vibrate],
  ['ada', 'PUT /spaces/{space}/hubs/{hub}', { name: 'Next 2' }],
  ['ada', 'GET /spaces/{space}/connections'],
  ['ada', 'DELETE /devices/{band}/link'],
  ['ada', 'GET /devices/{band}'],
  ['ada', 'DELETE /spaces/{space}/connections/{hub}'],
  ['ada', 'GET /spaces/{space}/hubs/{hub}'],
  // Going
  ['ada', 'DELETE /spaces/{space}/members/vera'],
  ['vera', 'GET /devices'],
  ['vera', 'POST /invitations/{linkCode}/accept'],
  ['ada', 'DELETE /devices/{band}'],
  ['ada', 'GET /devices/{band}'],
  ['ada', 'DELETE /me'],
  ['ada', 'GET /me'],
  ['ada', 'GET /devices'],
];

/** What the stand-in leaves out: each test writes the history, and the page reads none of the others. */
const NOT_THERE = ['lastUse', 'cable', 'space', 'visitor'];
const isCode = /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/;
const isId = /^(?:[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{64})$/;
/** One of the two servers, with the names of the ids that it gave. */
function side(ask) {
  const ids = {};
  const fill = (text) => text.replace(/\{(\w+)\}/g, (_, name) => ids[name] ?? name);
  const plain = (value, key) => {
    if (Array.isArray(value)) return value.map((one) => plain(one)).sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([name]) => !NOT_THERE.includes(name)).map(([name, one]) => [plain(name), plain(one, name)]).sort(([x], [y]) => (x < y ? -1 : 1)));
    if (['createdAt', 'lastAckAt', 'expires', 'secret'].includes(key)) return typeof value;
    if (typeof value !== 'string') return value;
    const name = Object.keys(ids).find((one) => ids[one] === value);
    return name ? `{${name}}` : isId.test(value) ? 'an id' : isCode.test(value) ? 'a code' : value;
  };
  return async ([who, what, body, name]) => {
    const [method, path] = fill(what).split(' ');
    const response = await ask(path, fill(who), method, body && fill(JSON.stringify(body)));
    const answer = response.status === 204 ? null : await response.json();
    if (name) Object.assign(ids, { [name]: answer.id }, answer.code && { [name + 'Code']: answer.code });
    return { status: response.status, ...plain({ answer }) };
  };
}
/** Every value by where it is. */
const flat = (value, at = '') => (value && typeof value === 'object' && Object.keys(value).length ? Object.assign({}, ...Object.entries(value).map(([key, one]) => flat(one, `${at}.${key}`))) : { [at]: JSON.stringify(value) });
const headers = (jwt) => ({ Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' });
/** A person by their name, or whoever has a link. */
const guestOf = (who) => (isCode.test(who) ? `cg_${who}_phone` : null);

it('the stand-in of the browser tests answers what this server does', async () => {
  const theirs = side((path, who, method, body) => fetch(standIn.origin + '/api/v1' + path, { method, headers: headers(guestOf(who) ?? standIn.token(who)), body }));
  const ours = side((path, who, method, body) => b.w.mf.dispatchFetch(base + path, { method, headers: headers(guestOf(who) ?? token(who)), body }));
  const different = [];
  for (const request of REQUESTS) {
    const [real, fake] = [await ours(request), await theirs(request)];
    const places = real.status === fake.status ? new Set([...Object.keys(flat(real)), ...Object.keys(flat(fake))]) : ['.status', '.answer.error'];
    for (const at of places) if (flat(real)[at] !== flat(fake)[at]) different.push(`${request[0]}: ${request[1]} · ${at.slice(1)}: ${flat(real)[at]}, and the stand-in says ${flat(fake)[at]}`);
  }
  expect(different).toEqual([]);
  expect(standIn.violations).toEqual([]);
});
