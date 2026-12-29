#!/usr/bin/env bash
# Which jobs of the `ci` workflow have something to test in GITHUB_SHA, as outputs of its `plan` job. When anything is not
# certain, they run.
#
# A PR runs what its own changes reach. A push to a branch runs what changed since the last commit there that passed
# `ci-ok`: what failed is tested until it passes, also when the commits after it are about something else. What a PR
# already tested does not run again when it is squashed.
set -euo pipefail

passed() {
	[ "$(gh api "repos/$GITHUB_REPOSITORY/commits/$1/check-runs?check_name=ci-ok" --jq '.check_runs | sort_by(.started_at) | last | .conclusion')" = success ]
}

# A PR was squashed into GITHUB_SHA, and its last commit had these same files on top of the same branch, and passed.
tested() {
	local head
	head="$(gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/pulls" --jq ".[] | select(.merge_commit_sha == \"$GITHUB_SHA\") | .head.sha")" || return 1
	[ -n "$head" ] || return 1
	git fetch --quiet origin "$head" || return 1
	git merge-base --is-ancestor "$GITHUB_SHA^" "$head" || return 1
	git diff --quiet "$head" "$GITHUB_SHA" || return 1
	# Only a run on `main` writes the caches every PR reads. And a PR that changes these checks does not vouch for itself.
	git diff --quiet "$GITHUB_SHA^" "$GITHUB_SHA" -- "${ci[@]}" pnpm-lock.yaml apps/android/gradle ':(glob)apps/android/**/*.gradle.kts' || return 1
	passed "$head"
}

# job <name> <what it reads>: whether any of it changed. scripts/test/ci-plan.test.mjs looks for what is missing here.
job() {
	local name="$1"
	shift
	if [ -n "$from" ] && git diff --quiet "$from" "$to" -- "$@"; then echo "$name=false"; else echo "$name=true"; fi
}

ci=(.github/actions .github/workflows/ci.yml scripts/ci-plan.sh)
node=("${ci[@]}" .nvmrc package.json pnpm-lock.yaml pnpm-workspace.yaml)

from=
to="$GITHUB_SHA"
if [ "$GITHUB_EVENT_NAME" = pull_request ]; then
	# GITHUB_SHA is the PR already merged into its base, which is the first parent.
	from="$GITHUB_SHA^"
else
	for sha in $(git rev-list --first-parent --max-count=20 "$GITHUB_SHA^"); do
		if passed "$sha"; then
			from="$sha"
			break
		fi
	done
	if tested; then to="$GITHUB_SHA^"; fi
fi

# Types, names, docs and the unit tests of every package, in a minute.
job check .
job worker "${node[@]}" apps/worker packages scripts/setup-local.mjs scripts/slow-first.mts apps/web/browser/server.mjs \
	':(exclude,glob)packages/**/*.test.*'
job web "${node[@]}" apps/web packages/core scripts/slow-first.mts \
	':(exclude,glob)packages/**/*.test.*' ':(exclude,glob)apps/web/src/**/*.test.*'
# It runs the example of the OAuth guide.
job e2e "${node[@]}" e2e apps/web apps/worker packages docs/developers/oauth.md scripts/build.mjs scripts/setup-local.mjs scripts/slow-first.mts \
	':(exclude,glob)packages/**/*.test.*' ':(exclude,glob)apps/**/*.test.*' ':(exclude)apps/web/browser' ':(exclude)e2e/test'
# With the rules of its offline panel, the set-up of a hub that it carries, and the cases that its tests read together with those of the web app.
job android "${ci[@]}" apps/android apps/web/src/api/offline.ts apps/web/src/api/hub-device.ts apps/web/src/screens/HubInApp.tsx \
	apps/web/src/screens/Networks.tsx apps/web/src/cable/phone.ts apps/web/src/cable/pieces.ts apps/web/src/cable/wifi.ts packages/core/test/cases
