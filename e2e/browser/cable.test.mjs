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

test('with the hub on a cable everything goes through the phone, and nothing through PiShock', async (t) => {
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
		return { device: device.id, link: (await call('POST', `/devices/${device.id}/invitations`, { kind: 'guest', grant })).id };
	}, { username: DEFAULT_PISHOCK.username, apiKey: DEFAULT_PISHOCK.apiKey, shocker: SHOCKER });
	const guest = await world.person();
	await guest.goto(`${world.origin}/g/${link}`);
	const touch = await fingers(guest);
	let phone;

	await t.test('the page pairs the shocker with its device, and gives the app a key', async () => {
		await owner.goto(`${world.origin}/?cable=${STATE}&hub=Next&shockers=${SHOCKER},999&phone=Pixel%209`);
		await owner.getByRole('heading', { name: 'PiShock Next' }).waitFor();
		assert.equal(await owner.getByLabel(`Shocker ${SHOCKER}`).inputValue(), device);
		assert.equal(await owner.getByLabel('Shocker 999').inputValue(), '');
		await owner.getByRole('button', { name: 'Activar el modo cable' }).tap();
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

	await t.test('without the phone nothing is sent, not even through PiShock', async () => {
		phone.ws.close();
		await guest.getByText('El móvil del cable no está conectado').waitFor();
		await touch.down(1, print(guest));
		await sleep(1500);
		await touch.up(1);
		assert.deepEqual(world.providers.commands, []);
	});

	await t.test('turning it off gives the device back to PiShock', async () => {
		await owner.goto(`${world.origin}/#aparatos`);
		await owner.getByRole('button', { name: /Collar/ }).first().tap();
		await owner.getByRole('button', { name: 'Desactivar el modo cable' }).tap();
		await owner.getByText('Hecho').waitFor();
		await guest.reload();
		await guest.locator('.dot.good').waitFor();
		await touch.down(1, print(guest));
		await until(() => world.providers.commands.some((c) => c.intensity > 0), 'PiShock');
		await touch.up(1);
		await until(() => world.sent().at(-1) === 'stop', 'the stop');
	});

	assert.deepEqual(world.errors, []);
	assert.deepEqual(world.unexpected, []);
});
