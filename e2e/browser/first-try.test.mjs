import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DEFAULT_PISHOCK } from '../providers.mjs';
import { fingers, pick, sleep, startWorld, until } from './world.mjs';

let world;
before(async () => (world = await startWorld()));
after(() => world?.close());

const linked = (page) => page.locator('.link', { hasText: 'Puesto' }).waitFor();
const print = (page) => page.getByRole('button', { name: /^Huella\./ });
const tab = (page, name) => page.locator('.nav button', { hasText: name });
const shocker = DEFAULT_PISHOCK.owned[0];

/** Nothing more reaches the shocker for longer than a pulse, and the last thing it heard was a stop. */
async function staysStopped() {
	const count = world.sent().length;
	assert.equal(world.sent().at(-1), 'stop');
	await sleep(1500);
	// A retried stop may follow the first.
	assert.deepEqual(world.sent().slice(count).filter((c) => c !== 'stop'), []);
}

test('a first try: sign in, link a PiShock, hold, stop, invite someone and take it back', async (t) => {
	const owner = await world.person({ signsInAs: 'user_owner', ttlSeconds: 6 });

	await t.test('signs in', async () => {
		await owner.goto(world.origin);
		await owner.getByRole('button', { name: 'Entrar' }).tap();
		await owner.getByRole('link', { name: 'Añadir un aparato' }).tap();
		await owner.getByRole('heading', { name: 'Añadir' }).waitFor();
	});

	await t.test('creates a device and links it to a shocker of the account', async () => {
		await owner.getByRole('link', { name: 'PiShock' }).tap();
		await owner.getByRole('link', { name: 'Wi-Fi' }).or(owner.getByLabel('Usuario')).first().waitFor();
		if (await owner.getByRole('link', { name: 'Wi-Fi' }).count()) await owner.getByRole('link', { name: 'Wi-Fi' }).tap();
		await owner.getByLabel('Usuario').fill(DEFAULT_PISHOCK.username);
		await owner.getByLabel('Clave de API').fill('wrong');
		await owner.getByRole('button', { name: 'Conectar' }).tap();
		await owner.getByText('PiShock no reconoce el usuario o la clave.').waitFor();
		await owner.getByRole('button', { name: 'Corregir los datos' }).tap();
		await owner.getByLabel('Usuario').fill(DEFAULT_PISHOCK.username);
		await owner.getByLabel('Clave de API').fill(DEFAULT_PISHOCK.apiKey);
		await owner.getByRole('button', { name: 'Conectar' }).tap();
		await owner.getByRole('button', { name: new RegExp(`^${shocker.Name}`) }).tap();
		await owner.getByRole('textbox', { name: 'Nombre' }).fill('Collar');
		await owner.getByRole('button', { name: 'Añadir' }).tap();
		await linked(owner);
		assert.deepEqual(world.sent(), []);
	});

	const touch = await fingers(owner);

	await t.test('sends while the finger is down and stops when it lifts', async () => {
		await touch.down(1, print(owner));
		await until(() => world.sent().length === 3, 'three pulses');
		const lifted = Date.now();
		await touch.up(1);
		await until(() => world.sent().at(-1) === 'stop', 'the stop');
		assert.deepEqual(world.sent().slice(0, 3), ['vibrate 20', 'vibrate 20', 'vibrate 20']);
		assert.equal(world.providers.commands[2].endpoint, 'broker');
		const stop = world.providers.commands.find((c) => c.intensity === 0);
		assert.ok(stop.at - lifted < 500, `the stop took ${stop.at - lifted} ms`);
		assert.deepEqual([...new Set(world.providers.commands.map((c) => c.target))], [`shocker:${shocker.ShockerId}`]);
		await staysStopped();
	});

	await t.test('shocks in Electro, and a refused stop is retried and told', async () => {
		await pick(owner, 'Electro');
		await sleep(200);
		assert.equal(world.sent().at(-1), 'stop');
		await touch.down(1, print(owner));
		await until(() => world.sent().at(-1) === 'shock 20', 'a shock');
		world.providers.configure({ status: 500 });
		await touch.up(1);
		const again = owner.getByRole('button', { name: 'Parar otra vez' });
		await again.waitFor();
		world.providers.configure({ status: null });
		await again.tap();
		await again.waitFor({ state: 'detached' });
		await staysStopped();
	});

	await t.test('keeps working after the sign-in token of the live link expired', async () => {
		await sleep(7000);
		await linked(owner);
		const before = world.sent().length;
		await touch.down(1, print(owner));
		await until(() => world.sent().length > before, 'a pulse');
		await touch.up(1);
		await until(() => world.sent().at(-1) === 'stop', 'the stop');
	});

	await t.test('gives an Android widget a key that sends its shot, stops, and does nothing else', async () => {
		const phone = await world.person({ user: 'user_owner' });
		await phone.goto(`${world.origin}/?widget=7&state=nonce-of-the-widget`);
		await phone.getByRole('button', { name: /^Modo: / }).tap();
		await phone.getByRole('button', { name: 'Electro', exact: true }).tap();
		await phone.getByRole('button', { name: 'Guardar widget' }).tap();
		const href = await phone.getByRole('link', { name: 'Volver a la pantalla de inicio' }).getAttribute('href');
		const extra = (name) => decodeURIComponent(new RegExp(`;S\\.${name}=([^;]*);`).exec(href)[1]);
		assert.equal(extra('server'), world.origin);
		assert.equal(extra('name'), 'Collar');

		const call = (method, path, body) =>
			fetch(`${world.origin}/api/v1/devices/${extra('device')}${path}`, {
				method,
				headers: { authorization: `Bearer ${extra('key')}`, 'content-type': 'application/json' },
				body: body && JSON.stringify(body),
			});
		const shot = { mode: 'shock', intensity: 20, durationMs: 1000 };
		assert.equal((await call('POST', '/commands', { ...shot, durationMs: 1100 })).status, 403);
		assert.equal((await call('GET', '')).status, 403);
		assert.equal(world.sent().at(-1), 'stop');
		assert.equal((await call('POST', '/commands', shot)).status, 200);
		await until(() => world.sent().at(-1) === 'shock 20', 'the shot');
		assert.equal((await call('POST', '/stop')).status, 200);
		await staysStopped();
		assert.equal((await (await call('GET', '/state')).json()).mode, null);
	});

	await t.test('a guest sees only what was allowed, up to the cap, until the link is taken back', async () => {
		await tab(owner, 'Acceso').tap();
		await owner.getByRole('link', { name: 'Invitar', exact: true }).tap();
		await owner.getByRole('button', { name: /^Enlace público/ }).tap();
		await owner.getByRole('button', { name: 'Seguir' }).tap();
		await owner.getByLabel('Vibración').check();
		await owner.getByLabel(/^Máximo/).fill('10');
		await owner.getByRole('button', { name: 'Crear enlace' }).tap();
		const link = await owner.getByLabel('Enlace de invitación').inputValue();

		const preview = await (await fetch(link, { headers: { 'Accept-Language': 'es-ES,es;q=0.9' } })).text();
		const shown = (property) => new RegExp(`property="og:${property}" content="([^"]*)"`).exec(preview)?.[1];
		assert.match(shown('title'), /invitado$/);
		assert.match(shown('description'), /^Abre el enlace para controlar .+\.$/);
		assert.match(await (await fetch(link)).text(), /content="Open the link to control /);
		const picture = await fetch(shown('image'));
		assert.equal(picture.headers.get('content-type'), 'image/jpeg');

		const guest = await world.person();
		await guest.goto(link);
		await linked(guest);
		// One mode, and nothing that opens others.
		assert.equal(await guest.locator('.mode.only').getAttribute('aria-label'), 'Modo: Vibración');
		assert.equal(await guest.getByRole('button', { name: /^Modo: / }).count(), 0);
		const before = world.sent().length;
		const guestTouch = await fingers(guest);
		await guestTouch.down(1, print(guest));
		await until(() => world.sent().length > before, 'a pulse of the guest');
		assert.equal(world.sent().at(-1), 'vibrate 10');

		await owner.getByRole('button', { name: 'Anular' }).tap();
		await owner.locator('.action.danger').tap();
		// The sheet that closes has a notice of its own, and it may still be there.
		await owner.getByText('Enlace anulado').first().waitFor();
		await until(() => world.sent().at(-1) === 'stop', 'the stop');
		await guest.getByText('Invitación terminada').waitFor({ timeout: 15_000 });
		await staysStopped();
		await guestTouch.up(1);
	});

	await t.test('someone with no device accepts an invitation with a new account, uses it and loses it', async () => {
		await owner.getByRole('link', { name: 'Invitar', exact: true }).tap();
		await owner.getByRole('button', { name: /^Una persona/ }).tap();
		await owner.getByLabel('Su nombre').fill('Vera');
		await owner.getByRole('button', { name: 'Seguir' }).tap();
		await owner.getByLabel('Vibración').check();
		await owner.getByRole('button', { name: 'Crear enlace' }).tap();
		const link = await owner.getByLabel('Enlace de invitación').inputValue();

		const vera = await world.person({ signsInAs: 'user_vera' });
		await vera.goto(link);
		await vera.getByText('Vibración, hasta 20 %').waitFor();
		await vera.getByRole('button', { name: 'Entrar' }).tap();
		await vera.getByRole('button', { name: 'Aceptar' }).tap();
		await linked(vera);
		const before = world.sent().length;
		const veraTouch = await fingers(vera);
		await veraTouch.down(1, print(vera));
		await until(() => world.sent().length > before, 'a pulse of the member');
		assert.equal(world.sent().at(-1), 'vibrate 20');

		await tab(owner, 'Control').tap();
		await tab(owner, 'Acceso').tap();
		await owner.getByRole('link', { name: /^Vera/ }).tap();
		await owner.getByRole('button', { name: 'Quitar acceso' }).tap();
		await owner.getByRole('button', { name: 'Quitar', exact: true }).tap();
		await until(() => world.sent().at(-1) === 'stop', 'the stop');
		await vera.getByText('¿Qué vas a controlar?').waitFor({ timeout: 15_000 });
		await staysStopped();
		await veraTouch.up(1);
	});

	assert.deepEqual(world.errors, []);
	assert.deepEqual(world.unexpected, []);
	assert.deepEqual(world.urls.filter((url) => /bearer|token=/i.test(url)), []);
});
