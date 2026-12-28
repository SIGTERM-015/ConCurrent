---
title: Contributing
description: Set up the workspace, run the checks and prepare a pull request.
---

Use Node 22+ and pnpm 11. From the repository root, install dependencies and run the same checks as CI:

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
pnpm test:browser
```

For local development with a seeded D1 database and `.dev.vars`, run `pnpm setup:local` and `pnpm --filter @concurrent/web build` before `pnpm dev` (see [Quick start](../quick-start/)).

The test suite (`pnpm test`) covers `@concurrent/core`, `@concurrent/drivers`, `@concurrent/integrations`, `@concurrent/worker`, `@concurrent/web`, release planning, local setup, commit subjects, the local fake provider and Clerk harness in `e2e/`, and this docs site (both versions, plus an internal link check). `pnpm test:browser` needs Chromium (`pnpm --filter @concurrent/e2e exec playwright install chromium`). It drives the web app on its own (including accessibility checks), and then the built Worker and web app together with fake providers: sign in, link, hold, stop and invite. The root `pnpm build` builds the web app first, builds the Worker with `cf build`, and fails if either `bundle/index.js` or `assets/index.html` is missing. When `apps/android` changes, CI also runs Gradle lint, unit tests, APK builds and Android emulator instrumented tests.

CI splits the slow suites over several machines. When a new test file takes more than some 20 seconds, add it to the list in `apps/worker/vitest.config.ts` or `apps/web/vite.config.ts`, so that it starts first.

## Edit the docs

Edit `docs/deploy.md`, `docs/architecture.md`, `docs/api.md` and `docs/releases.md` in the root `docs/` directory. The docs build (`apps/docs/scripts/sync-docs.mjs`) copies them into the site and extracts the grant table for the concepts page. Edit `docs/android.md` in `docs/` for Android build and signing details, and other site pages under `apps/docs/src/content/docs/`.

The site has two versions. Nightly is built from `main` on every merge. Stable is built from the tag of the latest stable release, so a page there changes with the next one. `DOCS_CHANNEL` and `DOCS_STABLE` in `apps/docs/site.mjs` pick which one a build is. Every page is also published as Markdown for agents, with `llms.txt` as the index. A new page goes in `SIDEBAR` in the same file, and a new component used in an MDX page needs its text in `apps/docs/src/lib/markdown.ts`. The build fails if either is missing.

The site takes its look from the app. After changing the fingerprint in `apps/web/src/ui/ink.ts`, run `node scripts/docs-art.mjs` in `apps/web`.

## Prepare a pull request

Use a Conventional Commit subject for each commit and the PR title, for example `docs: explain guest invitations`. Use a lower-case description and omit the final period. Installation sets up the local commit message hook. The `pr-title` workflow checks both the PR title and its commits with the same validator.

## From merge to release

Target `main` for normal changes. Maintainers squash merge PRs, so the PR title becomes the commit subject used in release notes. The nightly workflow checks for changes to anything that ships (`apps/worker`, `apps/web`, `apps/android`, `packages/*`, root workspace manifests, excluding tests and Markdown) and a passing `ci-ok`. A maintainer can promote the latest nightly commit to stable. The workflow creates the tags and stamps the version into the Worker. See [Releases and channels](../releases/) for stable fixes and release procedures.
