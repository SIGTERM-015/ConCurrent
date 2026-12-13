// Bundles the Worker into dist/ with the release version stamped in. `CONCURRENT_VERSION` unset builds a dev bundle.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const version = process.env.CONCURRENT_VERSION ?? '0.0.0-dev';
const cwd = fileURLToPath(new URL('../apps/worker', import.meta.url));
const result = spawnSync(
	'pnpm',
	['exec', 'wrangler', 'deploy', '--dry-run', '--outdir', 'dist', '--define', `CONCURRENT_VERSION:${JSON.stringify(JSON.stringify(version))}`],
	{ cwd, stdio: 'inherit' },
);
process.exit(result.status ?? 1);
