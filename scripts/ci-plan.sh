#!/usr/bin/env bash
# What the `ci` workflow has to run for GITHUB_SHA, as outputs of its `plan` job. BASE is what it is compared with.
#
# tested=true: a PR was squashed, and its last commit had these same files on top of the same `main` and passed `ci-ok`.
# Running it all again would only say the same, later. When anything is not certain, everything runs.
set -euo pipefail

tested() {
	[ "$GITHUB_EVENT_NAME" = push ] || return 1
	local head
	head="$(gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/pulls" --jq ".[] | select(.merge_commit_sha == \"$GITHUB_SHA\") | .head.sha")" || return 1
	[ -n "$head" ] || return 1
	git fetch --quiet origin "$head" || return 1
	git merge-base --is-ancestor "$GITHUB_SHA^" "$head" || return 1
	git diff --quiet "$head" "$GITHUB_SHA" || return 1
	# Only a run on `main` writes the caches every PR reads. And a PR that changes these checks does not vouch for itself.
	git diff --quiet "$GITHUB_SHA^" "$GITHUB_SHA" -- .github scripts/ci-plan.sh pnpm-lock.yaml apps/android/gradle ':(glob)apps/android/**/*.gradle.kts' || return 1
	[ "$(gh api "repos/$GITHUB_REPOSITORY/commits/$head/check-runs?check_name=ci-ok" --jq '.check_runs | sort_by(.started_at) | last | .conclusion')" = success ]
}

if tested; then
	echo tested=true
	echo android=false
	exit
fi
echo tested=false
# Three dots: what this branch changed, not what `main` did meanwhile. When git cannot tell, it runs.
if git diff --quiet "$BASE...HEAD" -- apps/android apps/web/src/api/offline.ts apps/web/src/api/hub-device.ts packages/core/test/cases .github scripts/ci-plan.sh; then echo android=false; else echo android=true; fi
