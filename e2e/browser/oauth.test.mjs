import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { startWorld } from './world.mjs';

let world, folder, program;
before(async () => {
	world = await startWorld();
	folder = await mkdtemp(join(tmpdir(), 'oauth-'));
});
after(async () => {
	program?.kill();
	await world?.close();
	await rm(folder, { recursive: true, force: true });
});

test('the example of the guide connects someone who has to sign in first', async () => {
	const guide = await readFile(new URL('../../apps/docs/src/content/docs/oauth.md', import.meta.url), 'utf8');
	await writeFile(join(folder, 'lights.mjs'), /```js\n([\s\S]+?)```/.exec(guide)[1]);

	const owner = await world.person({ user: 'user_owner' });
	await owner.goto(world.origin);
	await owner.evaluate(async () => {
		const post = async (path, body) => {
			const headers = { Authorization: 'Bearer ' + (await window.__token('user_owner')), 'Content-Type': 'application/json' };
			return (await fetch('/api/v1' + path, { method: 'POST', headers, body: JSON.stringify(body) })).json();
		};
		const space = await post('/spaces', { name: 'Casa' });
		await post(`/spaces/${space.id}/devices`, { name: 'Collar', kind: 'pishock' });
	});

	program = spawn(process.execPath, [join(folder, 'lights.mjs'), world.origin]);
	let said = '';
	const ended = new Promise((resolve) => program.on('close', resolve));
	program.stderr.on('data', (data) => (said += data));
	const address = await new Promise((resolve, reject) => {
		program.stdout.on('data', (data) => {
			said += data;
			const [, found] = /Open (\S+)\n/.exec(said) ?? [];
			if (found) resolve(found);
		});
		void ended.then(() => reject(new Error(said)));
	});

	const page = await world.person({ signsInAs: 'user_owner' });
	const response = await page.goto(address);
	assert.equal(response.headers()['x-frame-options'], 'DENY');
	assert.equal(response.headers()['content-security-policy'], "frame-ancestors 'none'");
	assert.equal(response.headers()['cache-control'], 'no-store');
	await page.getByRole('button', { name: 'Entrar' }).tap();
	await page.getByRole('heading', { name: 'My lights quiere usar tu aparato' }).waitFor();
	await page.getByRole('button', { name: 'Autorizar', exact: true }).tap();
	await page.getByText('Done. You can close this page.').waitFor();
	assert.equal(await ended, 0, said);
	assert.match(said, /Collar: vibrated, up to 20%/);

	await owner.goto(world.origin + '/#/acceso');
	await owner.reload();
	await owner.getByText(/^(Avanzado|Advanced)$/).click();
	await owner.getByText('My lights', { exact: true }).waitFor();
	// An address that is not there is not the page of the app.
	assert.equal((await fetch(world.origin + '/.well-known/openid-configuration')).status, 404);
	assert.deepEqual(world.unexpected, []);
	assert.deepEqual(world.errors, []);
});
