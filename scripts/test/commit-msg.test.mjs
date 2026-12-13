import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCommitMessage } from '../check-commit-msg.mjs';

test('accepts Conventional Commit subjects', () => {
	for (const subject of ['feat: add the nightly channel', 'fix(worker): keep the lock', 'refactor(api)!: drop v0']) {
		assert.deepEqual(checkCommitMessage(`${subject}\n`), [], subject);
	}
});

test('rejects non conventional subjects, capitals, trailing periods and AI attribution', () => {
	assert.equal(checkCommitMessage('Add the channel\n').length, 1);
	assert.match(checkCommitMessage('feat: Add the channel\n')[0], /upper-case/);
	assert.match(checkCommitMessage('feat: add the channel.\n')[0], /period/);
	assert.match(checkCommitMessage('feat: add it\n\nCo-Authored-By: Claude <x@y.z>\n')[0], /AI attribution/);
});
