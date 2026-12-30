import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DEFAULT_PISHOCK } from '../providers.mjs';
import { fingers, pick, startWorld, until } from './world.mjs';

let world;
before(async () => (world = await startWorld()));
after(() => world?.close());

const print = (page) => page.getByRole('button', { name: /^Huella\./ });
const outputs = () => world.providers.commands.filter((c) => c.intensity > 0);
const sent = () => outputs().map((c) => `${c.mode} ${c.intensity}`);

test('a vibration goes a second before the shock of someone who holds', async () => {
	const owner = await world.person({ user: 'user_owner' });
	await owner.goto(world.origin);
	const link = await owner.evaluate(async ({ username, apiKey, shocker }) => {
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
		await call('PATCH', `/devices/${device.id}`, { warn: 0 });
		const grant = { view: true, vibrate: true, sound: false, shock: true, maxIntensity: 30, maxDuration: 10, cooldown: 0, games: false, webhooks: false };
		return (await call('POST', `/spaces/${space.id}/invitations`, { kind: 'guest', grant, devices: [device.id] })).code;
	}, { username: DEFAULT_PISHOCK.username, apiKey: DEFAULT_PISHOCK.apiKey, shocker: DEFAULT_PISHOCK.owned[0].ShockerId });

	const guest = await world.person();
	await guest.goto(`${world.origin}/g/${link}`);
	await pick(guest, 'Electro');
	await guest.locator('.choice', { hasText: 'Vibrar antes' }).getByText('Cada descarga').waitFor();
	const touch = await fingers(guest);

	await touch.down(1, print(guest));
	await until(() => sent().at(-1) === 'shock 20', 'the shock');
	await touch.up(1);
	await until(() => world.sent().at(-1) === 'stop', 'the stop');
	const [warning, shock] = outputs();
	assert.deepEqual(sent().slice(0, 2), ['vibrate 50', 'shock 20']);
	assert.ok(shock.at - warning.at >= 950 && shock.at - warning.at < 1600, `the shock went ${shock.at - warning.at} ms later`);

	assert.deepEqual(world.errors, []);
	assert.deepEqual(world.unexpected, []);
});
