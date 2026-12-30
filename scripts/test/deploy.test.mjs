import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configFor } from '../deploy.mjs';

const built = {
	name: 'concurrent',
	workersDev: true,
	env: {
		VERSION: { type: 'text', value: '0.2.0' },
		DB: { type: 'd1', name: 'concurrent' },
		SESSIONS: { type: 'durable-object', worker: 'concurrent', exportName: 'DeviceSession' },
		HUBS: { type: 'durable-object', worker: 'concurrent', exportName: 'HubSession' },
		ACCOUNTS: { type: 'durable-object', worker: 'concurrent', exportName: 'AccountBudget' },
		ANDROID_CERT_SHA256: { type: 'text', value: '' },
	},
};

test('a deployment gets its own name, domains and database, and keeps the rest of the build', () => {
	assert.deepEqual(configFor(built, { name: 'other', domains: 'a.example,b.example', databaseId: 'uuid', certificates: 'AA:BB', contact: 'us@a.example' }), {
		name: 'other',
		workersDev: true,
		domains: ['a.example', 'b.example'],
		env: {
			VERSION: { type: 'text', value: '0.2.0' },
			DB: { type: 'd1', name: 'concurrent', id: 'uuid' },
			SESSIONS: { type: 'durable-object', worker: 'other', exportName: 'DeviceSession' },
			HUBS: { type: 'durable-object', worker: 'other', exportName: 'HubSession' },
			ACCOUNTS: { type: 'durable-object', worker: 'other', exportName: 'AccountBudget' },
			ANDROID_CERT_SHA256: { type: 'text', value: 'AA:BB' },
			CONTACT: { type: 'text', value: 'us@a.example' },
		},
	});
});

test('without a database it stops, instead of taking the one of another channel by its name', () => {
	assert.throws(() => configFor(built, { name: 'other', domains: 'a.example', databaseId: '' }), /databaseId is missing/);
});
