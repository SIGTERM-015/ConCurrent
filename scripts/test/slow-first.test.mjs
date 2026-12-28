import assert from 'node:assert/strict';
import { test } from 'node:test';
import { slowFirst } from '../slow-first.mts';

const files = ['d', 'a', 'slow', 'c', 'slowest', 'b', 'e'].map((name) => ({ moduleId: `/repo/test/${name}.test.mjs` }));
const names = (list) => list.map(({ moduleId }) => moduleId.slice('/repo/test/'.length, -'.test.mjs'.length));
const Sequencer = slowFirst(['slowest', 'slow']);

test('the slow files go first, and the rest by name', async () => {
	assert.deepEqual(names(await new Sequencer({ config: {} }).sort(files)), ['slowest', 'slow', 'a', 'b', 'c', 'd', 'e']);
});

test('every file is in one shard, and the slow ones are apart', async () => {
	const shard = async (index) => names(await new Sequencer({ config: { shard: { index, count: 3 } } }).shard(files));
	assert.deepEqual([await shard(1), await shard(2), await shard(3)], [['slowest', 'd', 'e'], ['slow', 'c'], ['a', 'b']]);
});
