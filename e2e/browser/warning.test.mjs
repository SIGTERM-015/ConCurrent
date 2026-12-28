import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DEFAULT_PISHOCK } from '../providers.mjs';
import { fingers, sleep, startWorld, until } from './world.mjs';

let world;
before(async () => (world = await startWorld()));
after(() => world?.close());

const print = (page) => page.getByRole('button', { name: /^Huella\./ });
const outputs = () => world.providers.commands.filter((c) => c.intensity > 0);
const sent = () => outputs().map((c) => `${c.mode} ${c.intensity}`);

test('a vibration goes before the shocks of someone, in a hold and in a tap', async (t) => {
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
		return (await call('POST', `/devices/${device.id}/invitations`, { kind: 'guest', grant })).id;
	}, { username: DEFAULT_PISHOCK.username, apiKey: DEFAULT_PISHOCK.apiKey, shocker: DEFAULT_PISHOCK.owned[0].ShockerId });

	const guest = await world.person();
	await guest.goto(`${world.origin}/g/${link}`);
	await guest.getByRole('button', { name: 'Electro', exact: true }).tap();
	await guest.locator('.choice', { hasText: 'Vibrar antes' }).getByText('De cada descarga').waitFor();
	const touch = await fingers(guest);

	await t.test('letting go during the vibration sends no shock', async () => {
		await touch.down(1, print(guest));
		await guest.locator('.read-state', { hasText: 'Suelta y no hay descarga' }).waitFor();
		await touch.up(1);
		await sleep(1500);
		assert.deepEqual(sent(), ['vibrate 50']);
	});

	await t.test('holding on sends the shock a second later', async () => {
		await touch.down(1, print(guest));
		await until(() => sent().at(-1) === 'shock 20', 'the shock');
		await touch.up(1);
		await until(() => world.sent().at(-1) === 'stop', 'the stop');
		assert.deepEqual(sent().slice(1, 3), ['vibrate 50', 'shock 20']);
		const [, warning, shock] = outputs();
		assert.ok(shock.at - warning.at >= 950 && shock.at - warning.at < 1600, `the shock went ${shock.at - warning.at} ms later`);
	});

	await t.test('a tap keeps its whole time for the shock, and ends by itself', async () => {
		await sleep(500);
		const before = sent().length;
		await guest.getByRole('button', { name: 'Toque', exact: true }).tap();
		await print(guest).tap();
		await until(() => sent().at(-1) === 'shock 20', 'the shock');
		await guest.locator('.read-state', { hasText: 'Parado' }).waitFor();
		await sleep(1200);
		const [warning, ...shocks] = outputs().slice(before);
		assert.equal(`${warning.mode} ${warning.intensity}`, 'vibrate 50');
		assert.ok(shocks.length >= 1 && shocks.every((c) => c.mode === 'shock'), sent().join());
		const { duration = shocks.at(-1).durationMs } = shocks.at(-1);
		const felt = shocks.at(-1).at + duration - shocks[0].at;
		assert.ok(felt > 850 && felt < 1300, `a tap of 1 s took ${felt} ms`);
	});

	assert.deepEqual(world.errors, []);
	assert.deepEqual(world.unexpected, []);
});
