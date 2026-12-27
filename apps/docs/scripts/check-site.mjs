// Builds the site in the two states it can be in, before and after the first stable release, and checks every link.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assemble } from './assemble.mjs';

const app = fileURLToPath(new URL('..', import.meta.url));
const at = (name) => `${app}${name}`;
const run = (command, args, env = {}) => execFileSync(command, args, { cwd: app, stdio: 'inherit', env: { ...process.env, ...env } });
const build = (channel, stable, outDir) =>
	run('pnpm', ['run', 'build', '--outDir', outDir], { DOCS_CHANNEL: channel, DOCS_STABLE: stable });

// Nightly is the same in both, but for the name of the stable version in the selector.
build('stable', '0.0.0', 'dist-stable');
build('nightly', '', 'dist');
for (const stable of [at('dist-stable'), undefined]) {
	assemble({ out: at('site'), nightly: at('dist'), stable });
	run('node', ['scripts/check-links.mjs']);
}
