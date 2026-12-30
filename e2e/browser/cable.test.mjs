import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { DEFAULT_PISHOCK } from '../providers.mjs';
import { fingers, sleep, startWorld, until } from './world.mjs';

let world;
before(async () => (world = await startWorld()));
after(() => world?.close());

const SHOCKER = DEFAULT_PISHOCK.owned[0].ShockerId;
const STATE = 'a-word-of-the-app-0123';
const print = (page) => page.getByRole('button', { name: /^Huella\./ });
/** With one device, its name on Control opens the ways to it, and with one way it opens nothing. */
const name = (page) => page.locator('.name button');

/** The app on the phone that has the hub: it takes every order and says so. */
async function plug(device, key) {
	const ws = new WebSocket(`${world.origin.replace('http', 'ws')}/api/v1/devices/${device}/cable`, { headers: { Authorization: 'Bearer ' + key } });
	const phone = { ws, orders: [], closed: null };
	ws.on('message', (data) => {
		const order = JSON.parse(data);
		if (order.type === 'clock' || order.type === 'access') return;
		phone.orders.push({ ...order, came: Date.now() });
		ws.send(JSON.stringify({ n: order.n, ok: true }));
	});
	ws.on('close', (code) => (phone.closed = code));
	await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
	return phone;
}

test('a hub on the cable of a phone gets its orders there, and through PiShock when the phone is not there', async (t) => {
	const owner = await world.person({ user: 'user_owner' });
	await owner.goto(world.origin);
	const { device, link } = await owner.evaluate(async ({ username, apiKey, shocker }) => {
		const call = async (method, path, body) => {
			const headers = { Authorization: 'Bearer ' + (await window.__token('user_owner')), 'Content-Type': 'application/json' };
			const response = await fetch('/api/v1' + path, { method, headers, body: JSON.stringify(body) });
			if (!response.ok) throw new Error(`${method} ${path}: ${await response.text()}`);
			return response.json();
		};
		const space = await call('POST', '/spaces', { name: 'Casa' });
		const device = await call('POST', `/spaces/${space.id}/devices`, { name: 'Collar', kind: 'pishock' });
		const connection = await call('POST', `/spaces/${space.id}/connections`, { label: 'Casa', account: { kind: 'pishock', username, apiKey } });
		await call('PUT', `/devices/${device.id}/link`, { connectionId: connection.id, remoteId: `shocker:${shocker}` });
		const grant = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 30, maxDuration: 10, cooldown: 0, games: false, webhooks: false };
		return { device: device.id, link: (await call('POST', `/spaces/${space.id}/invitations`, { kind: 'guest', grant, devices: [device.id] })).code };
	}, { username: DEFAULT_PISHOCK.username, apiKey: DEFAULT_PISHOCK.apiKey, shocker: SHOCKER });
	const guest = await world.person();
	await guest.goto(`${world.origin}/g/${link}`);
	const touch = await fingers(guest);
	let phone;

	await t.test('the page pairs the shocker with its device, and gives the app a key', async () => {
		await owner.goto(`${world.origin}/?cable=${STATE}&hub=Next&shockers=${SHOCKER},999&phone=Pixel%209`);
		await owner.getByRole('heading', { name: 'PiShock Next' }).waitFor();
		// PiShock says its number, so nobody is asked. The other one is nobody's, and only added if somebody marks it.
		await owner.locator('.formrow', { hasText: `Shocker ${SHOCKER}` }).getByText('Collar').waitFor();
		assert.equal(await owner.getByRole('checkbox', { name: 'Shocker 999' }).isChecked(), false);
		await owner.getByRole('button', { name: 'Activar USB' }).tap();
		const href = await owner.getByRole('link', { name: 'Volver a la app' }).getAttribute('href');
		const extras = Object.fromEntries([...href.matchAll(/S\.(\w+)=([^;]*);/g)].map(([, name, value]) => [name, decodeURIComponent(value)]));
		assert.equal(extras.state, STATE);
		assert.equal(extras.server, world.origin);
		const keys = JSON.parse(extras.keys);
		assert.deepEqual(keys.map(({ device, shocker }) => ({ device, shocker })), [{ device, shocker: SHOCKER }]);
		phone = await plug(device, keys[0].key);
	});

	await t.test('what a guest holds reaches the phone inside their limit, and stops when they let go', async () => {
		await guest.locator('.dot.good').waitFor();
		await touch.down(1, print(guest));
		await until(() => phone.orders.filter((o) => o.type === 'pulse').length >= 3, 'three pulses');
		await touch.up(1);
		const let_go = Date.now();
		await until(() => phone.orders.at(-1).type === 'stop', 'the stop');
		assert.ok(phone.orders.at(-1).came - let_go < 300, `the stop took ${phone.orders.at(-1).came - let_go} ms`);
		for (const { mode, intensity, ms } of phone.orders.filter((o) => o.type === 'pulse')) {
			assert.equal(mode, 'vibrate');
			assert.ok(intensity > 0 && intensity <= 30 && ms <= 1000, `${intensity} for ${ms} ms`);
		}
		assert.deepEqual(world.providers.commands, []);
	});

	await t.test('without the phone, who wants USB only sends nothing', async () => {
		await name(guest).tap();
		await guest.getByRole('heading', { name: 'Conexión' }).waitFor();
		await guest.getByRole('radio', { name: 'USB' }).check();
		await guest.getByRole('checkbox', { name: 'Cambiar si falla' }).uncheck();
		await guest.getByRole('button', { name: 'Listo' }).tap();
		phone.ws.close();
		await touch.down(1, print(guest));
		await guest.locator('.stamp', { hasText: 'Sin USB' }).waitFor();
		await sleep(1500);
		await touch.up(1);
		assert.deepEqual(world.providers.commands, []);
	});

	await t.test('without the phone the others go through PiShock', async () => {
		await guest.evaluate(() => localStorage.removeItem('concurrent-ways'));
		await guest.reload();
		await guest.locator('.dot.good').waitFor();
		await touch.down(1, print(guest));
		await until(() => world.providers.commands.some((c) => c.intensity > 0), 'PiShock');
		await touch.up(1);
		await until(() => world.sent().at(-1) === 'stop', 'the stop');
	});

	await t.test('turning USB off leaves the device with PiShock', async () => {
		await owner.goto(`${world.origin}/#devices`);
		await owner.getByRole('link', { name: /^Collar/ }).tap();
		await owner.getByRole('link', { name: /^Conexión/ }).tap();
		await owner.getByRole('button', { name: 'Quitar USB de Pixel 9' }).tap();
		await owner.getByText('Hecho').waitFor();
		await guest.reload();
		await guest.locator('.dot.good').waitFor();
		assert.equal(await name(guest).count(), 0);
		const before = world.providers.commands.length;
		await touch.down(1, print(guest));
		await until(() => world.providers.commands.slice(before).some((c) => c.intensity > 0), 'PiShock');
		await touch.up(1);
		await until(() => world.sent().at(-1) === 'stop', 'the stop');
	});

	assert.deepEqual(world.errors, []);
	assert.deepEqual(world.unexpected, []);
});
