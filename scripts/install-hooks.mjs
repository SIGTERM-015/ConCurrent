// Points git at .githooks so the commit-msg hook runs. `pnpm install` runs it through `prepare`.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
if (existsSync(`${root}.git`)) execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root });
