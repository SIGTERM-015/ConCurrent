import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const dir = new URL('../../.github/workflows/', import.meta.url);
/** The jobs of a workflow, each with its text, and what is above them. */
function jobsOf(text) {
	const [above, below] = text.split(/^jobs:\n/m);
	const [, ...parts] = below.split(/^  ([\w-]+):\n/m);
	return { above, jobs: parts.flatMap((name, i) => (i % 2 === 0 ? [{ name, text: parts[i + 1] }] : [])) };
}
const writes = (text) => [...text.matchAll(/([\w-]+): write(?:-all)?\b/g)].map(([, what]) => what);

test('a job that installs packages has nothing that it can write with, nor can it sign', () => {
	const installs = [];
	for (const file of readdirSync(dir)) {
		const { above, jobs } = jobsOf(readFileSync(new URL(file, dir), 'utf8'));
		assert.match(above, /^permissions:\n  contents: read\n/m, file);
		assert.deepEqual(writes(above), [], file);
		for (const { name, text } of jobs.filter((job) => /\.github\/actions\/setup|\b(?:pnpm|npm|npx|gradlew)\b/.test(job.text))) {
			installs.push(`${file} ${name}`);
			assert.deepEqual(writes(text), [], `${file} ${name}`);
		}
	}
	// That it looks at the ones that matter.
	for (const job of ['release.yml build', 'release.yml deploy', 'deploy-docs.yml build', 'ci.yml check']) assert.ok(installs.includes(job), job);
	assert.ok(!installs.includes('release.yml publish'));
});
