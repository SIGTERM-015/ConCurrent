// Builds the web app first and then the Worker, and fails if the built output is missing the Worker bundle
// or the web app's index.html.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKER_OUTPUT_REL = 'apps/worker/.cloudflare/output/v1/workers/default';

/** Verifies that the built Worker output contains both the Worker bundle and the web app assets. */
export function verifyWorkerOutput(rootDir) {
	const out = join(rootDir, WORKER_OUTPUT_REL);
	const bundle = join(out, 'bundle', 'index.js');
	const indexHtml = join(out, 'assets', 'index.html');
	if (!existsSync(bundle)) {
		throw new Error(`Build output is missing the Worker bundle at ${bundle}.`);
	}
	if (!existsSync(indexHtml)) {
		throw new Error(
			`Build output is missing web assets at ${indexHtml}. Build @concurrent/web before @concurrent/worker.`,
		);
	}
	return { bundle, indexHtml };
}

function runPnpm(args, cwd) {
	const result = spawnSync('pnpm', args, { cwd, stdio: 'inherit' });
	if (result.error) throw result.error;
	if (result.status !== 0) process.exit(result.status ?? 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
	runPnpm(['--filter', '@concurrent/web', 'build'], rootDir);
	runPnpm(['--filter', '@concurrent/worker', 'build'], rootDir);
	verifyWorkerOutput(rootDir);
}
