// Puts a built Worker on one of our addresses, after the migrations it needs. The build is the same for everybody, so
// the name, the domain and the database are filled in here. Run after `pnpm build`, or with a release unpacked in
// apps/worker, where `cf` is signed in: WORKER_NAME=… DOMAINS=… D1_ID=… node scripts/deploy.mjs [options of cf deploy]
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKER = fileURLToPath(new URL('../apps/worker/', import.meta.url));
const CONFIG = resolve(WORKER, '.cloudflare/output/v1/workers/default/worker.config.json');

export function configFor(config, { name, domains, databaseId, certificates = '', contact = '' }) {
	for (const [key, value] of Object.entries({ name, domains, databaseId })) if (!value) throw new Error(`${key} is missing.`);
	const { env } = config;
	return {
		...config,
		name,
		domains: domains.split(','),
		env: {
			...env,
			DB: { ...env.DB, id: databaseId },
			SESSIONS: { ...env.SESSIONS, worker: name },
			HUBS: { ...env.HUBS, worker: name },
			ACCOUNTS: { ...env.ACCOUNTS, worker: name },
			ANDROID_CERT_SHA256: { type: 'text', value: certificates },
			CONTACT: { type: 'text', value: contact },
		},
	};
}

function cf(...args) {
	const { status, error } = spawnSync('pnpm', ['exec', 'cf', ...args], { cwd: WORKER, stdio: 'inherit' });
	if (error) throw error;
	if (status !== 0) process.exit(status ?? 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { WORKER_NAME, DOMAINS, D1_ID, ANDROID_CERT_SHA256, CONTACT } = process.env;
	const options = process.argv.slice(2);
	const config = configFor(JSON.parse(readFileSync(CONFIG, 'utf8')), { name: WORKER_NAME, domains: DOMAINS, databaseId: D1_ID, certificates: ANDROID_CERT_SHA256, contact: CONTACT });
	writeFileSync(CONFIG, JSON.stringify(config));
	if (!options.includes('--dry-run')) cf('d1', 'migrations', 'apply', D1_ID, '--dir', 'migrations');
	cf('deploy', '--prebuilt', ...options);
}
