import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startWorld } from './world.mjs';

for (const [version, channel, icon] of [['0.2.0-nightly.20261227.9', 'nightly', '/nightly/icon.svg'], ['0.2.0', undefined, '/icon.svg']])
	test(`the same build at ${version} says ${channel ?? 'nothing'} of its channel`, async (t) => {
		const world = await startWorld({ version });
		t.after(() => world.close());
		const page = await world.person();
		await page.goto(world.origin);
		await page.getByText('ConCurrent', { exact: true }).waitFor();
		assert.equal(await page.evaluate(() => document.documentElement.dataset.channel), channel);
		assert.equal(await page.getByText('Nightly', { exact: true }).count(), channel ? 1 : 0);
		assert.equal(await page.locator('link[rel="icon"]').getAttribute('href'), icon);
		const manifest = await page.evaluate(async () => (await fetch(document.querySelector('link[rel="manifest"]').href)).json());
		assert.equal(manifest.name, channel ? 'ConCurrent Nightly' : 'ConCurrent');
		for (const { src } of manifest.icons) assert.equal((await fetch(world.origin + src)).headers.get('content-type')?.split('/')[0], 'image');
	});
