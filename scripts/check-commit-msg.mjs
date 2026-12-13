// Checks that a commit message or PR title follows Conventional Commits (lower-case description, no trailing period)
// and carries no AI attribution. The `commit-msg` hook in .githooks runs `node scripts/check-commit-msg.mjs <file>`;
// CI passes a message via `--stdin`. A bad message prints each reason and exits 1.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'];

const SUBJECT = new RegExp(`^(${TYPES.join('|')})(\\([a-z0-9][a-z0-9-]*\\))?(!)?: (\\S.*)$`);
// Messages git writes itself: merges, `git revert`, and `--fixup`/`--squash` commits that rebase folds away.
const GENERATED = /^(Merge |Revert "|fixup! |squash! |amend! )/;
const AI_TRAILER =
	/^\s*(?:co-authored-by|signed-off-by|generated[- ]by)\s*:.*\b(?:claude|anthropic|openai|chatgpt|codex|copilot|cursor|gemini|antigravity|llm|ai)\b/i;
const AI_FOOTER = /\bgenerated with\b|🤖/i;

export function checkCommitMessage(message) {
	const lines = message.split('\n').filter((line) => !line.startsWith('#'));
	const subject = lines.find((line) => line.trim() !== '')?.trimEnd();
	if (subject === undefined) return ['the commit message is empty'];
	const problems = [];
	if (!GENERATED.test(subject)) {
		const match = SUBJECT.exec(subject);
		if (!match) {
			problems.push(
				`"${subject}" is not a Conventional Commit: expected <type>(<scope>): <description>, with type one of ${TYPES.join(', ')}`,
			);
		} else {
			const description = match[4];
			if (/^[A-Z]/.test(description)) {
				problems.push(`"${subject}" starts the description with an upper-case letter; use a lower-case start`);
			}
			if (description.endsWith('.')) {
				problems.push(`"${subject}" ends with a period`);
			}
		}
	}
	for (const line of lines) {
		if (AI_TRAILER.test(line) || AI_FOOTER.test(line)) {
			problems.push(`AI attribution is not allowed: "${line.trim()}"`);
		}
	}
	return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const arg = process.argv[2];
	const text = arg === '--stdin' ? readFileSync(0, 'utf8') : readFileSync(arg, 'utf8');
	const problems = checkCommitMessage(text);
	for (const problem of problems) console.error(`commit-msg: ${problem}`);
	process.exit(problems.length > 0 ? 1 : 0);
}
