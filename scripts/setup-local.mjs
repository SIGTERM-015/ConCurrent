// Idempotent local setup for ConCurrent:
// 1. Creates apps/worker/.dev.vars with random local secrets if absent or blank (never overwrites set values).
// 2. Applies any unapplied D1 migrations in apps/worker/migrations/*.sql to the local Miniflare D1 database
//    that `cf dev` uses (DB-concurrent under apps/worker/.cloudflare/state/v3).
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCAL_D1_ID = 'DB-concurrent';
const MIGRATIONS_TABLE = 'd1_migrations';

const SECRET_GENERATORS = {
	GUEST_TOKEN_SECRET: () => randomBytes(32).toString('hex'),
	CREDENTIALS_KEY: () => randomBytes(32).toString('base64'),
};

/** Splits a migration SQL file into statements while keeping `CREATE TRIGGER ... END;` blocks intact. */
export function splitSqlStatements(rawSql) {
	const cleaned = rawSql.replace(/^--.*$/gm, '');
	const matches = cleaned.match(/\s*(?:CREATE\s+TRIGGER[\s\S]*?END;|[^;]+;)/gi) ?? [];
	return matches.map((s) => s.trim()).filter((s) => s.length > 0 && s !== ';');
}

/**
 * Ensures GUEST_TOKEN_SECRET and CREDENTIALS_KEY exist with non-empty values in `devVarsPath`.
 * Preserves all existing non-empty values and any other keys/comments in the file.
 */
export function ensureDevVars(devVarsPath) {
	const existing = existsSync(devVarsPath) ? readFileSync(devVarsPath, 'utf8') : '';
	const lines = existing ? existing.replace(/\r\n/g, '\n').split('\n') : [];
	if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

	const indexByKey = new Map();
	for (let i = 0; i < lines.length; i++) {
		const trimmed = lines[i].trim();
		if (!trimmed || trimmed.startsWith('#')) continue;
		const eq = lines[i].indexOf('=');
		if (eq === -1) continue;
		const key = lines[i].slice(0, eq).trim();
		const value = lines[i].slice(eq + 1).trim();
		indexByKey.set(key, { line: i, value });
	}

	const added = [];
	for (const [key, generate] of Object.entries(SECRET_GENERATORS)) {
		const found = indexByKey.get(key);
		if (found && found.value.length > 0) continue;
		const nextLine = `${key}=${generate()}`;
		if (found) lines[found.line] = nextLine;
		else lines.push(nextLine);
		added.push(key);
	}

	if (added.length > 0 || !existsSync(devVarsPath)) {
		mkdirSync(dirname(devVarsPath), { recursive: true });
		writeFileSync(devVarsPath, `${lines.join('\n')}\n`, { mode: 0o600 });
	}

	return { path: devVarsPath, added };
}

async function d1Raw(mf, databaseId, body) {
	const response = await mf.dispatchFetch(
		`http://localhost/cdn-cgi/local/explorer/api/d1/database/${encodeURIComponent(databaseId)}/raw`,
		{
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body),
		},
	);
	const payload = await response.json();
	if (!response.ok || !payload.success) {
		const message = payload.errors?.map((e) => e.message).join('; ') || `HTTP ${response.status}`;
		throw new Error(`Local D1 query failed: ${message}`);
	}
	return payload.result ?? [];
}

/**
 * Applies any unapplied SQL migrations in `migrationsDir` to the local Miniflare D1 database stored under
 * `persistRoot` (e.g. `apps/worker/.cloudflare/state/v3`), recording each in `d1_migrations`.
 */
export async function applyLocalMigrations({
	workerDir,
	migrationsDir = join(workerDir, 'migrations'),
	persistRoot = join(workerDir, '.cloudflare', 'state', 'v3'),
	databaseId = LOCAL_D1_ID,
}) {
	const workerRequire = createRequire(join(workerDir, 'package.json'));
	const { Miniflare } = workerRequire('miniflare');

	const files = readdirSync(migrationsDir)
		.filter((name) => name.endsWith('.sql'))
		.sort();

	const isolatedRoot = mkdtempSync(join(tmpdir(), 'concurrent-setup-local-'));
	const mf = new Miniflare({
		unsafeLocalExplorer: true,
		cf: false,
		resourcePersistencePath: resolve(persistRoot),
		unsafeEnableSharedStorage: true,
		isolatedResourcePersistencePath: isolatedRoot,
		workers: [
			{
				config: {
					name: 'concurrent-setup-local',
					compatibilityDate: '2026-12-01',
					manifest: {
						mainModule: 'index.mjs',
						modules: {
							'index.mjs': {
								type: 'esm',
								contents: 'export default { fetch() { return new Response(null, { status: 404 }); } };',
							},
						},
					},
				},
			},
		],
	});

	try {
		await d1Raw(mf, databaseId, {
			sql: `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);`,
		});
		const [loaded] = await d1Raw(mf, databaseId, {
			sql: `SELECT name FROM ${MIGRATIONS_TABLE} ORDER BY id;`,
		});
		const appliedSet = new Set((loaded?.results?.rows ?? []).map((row) => row[0]));

		const newlyApplied = [];
		for (const file of files) {
			if (appliedSet.has(file)) continue;
			const rawSql = readFileSync(join(migrationsDir, file), 'utf8');
			const statements = splitSqlStatements(rawSql);
			statements.push(`INSERT INTO ${MIGRATIONS_TABLE} (name) VALUES ('${file.replace(/'/g, "''")}');`);
			const results = await d1Raw(mf, databaseId, {
				batch: statements.map((sql) => ({ sql })),
			});
			for (const r of results) {
				if (r.success === false) {
					throw new Error(`Migration ${file} returned success=false`);
				}
			}
			newlyApplied.push(file);
		}
		return { applied: newlyApplied, skipped: files.filter((f) => appliedSet.has(f)), total: files.length };
	} finally {
		await mf.dispose().catch(() => {});
		rmSync(isolatedRoot, { recursive: true, force: true });
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
	const workerDir = join(rootDir, 'apps', 'worker');
	const devVars = ensureDevVars(join(workerDir, '.dev.vars'));
	if (devVars.added.length > 0) {
		console.log(`setup:local: wrote ${devVars.added.join(', ')} to apps/worker/.dev.vars`);
	} else {
		console.log('setup:local: apps/worker/.dev.vars already has GUEST_TOKEN_SECRET and CREDENTIALS_KEY');
	}
	const migrated = await applyLocalMigrations({ workerDir });
	if (migrated.applied.length > 0) {
		console.log(`setup:local: applied local D1 migrations: ${migrated.applied.join(', ')}`);
	} else {
		console.log(`setup:local: all ${migrated.total} local D1 migrations already applied`);
	}
}
