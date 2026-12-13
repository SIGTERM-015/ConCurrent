---
title: Contributing
description: Set up the workspace, run the checks and prepare a pull request.
---

Use a current Node 22 patch release and pnpm 11. From the repository root, install dependencies and run the same checks as CI.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
```

The tests cover release planning, commit subjects and the Worker. They also build this site and check its internal links. The root build runs the Worker build with the Cloudflare CLI (`cf build`). See the [quick start](../quick-start/) to run the health endpoint locally.

## Edit the docs

Edit the architecture and release guides in the root `docs/` directory. The docs build copies them into the site and extracts the grant table for the concepts page. Edit other pages under `apps/docs/src/content/docs/`.

## Prepare a pull request

Use a Conventional Commit subject for each commit and the PR title, for example `docs: explain guest invitations`. Use a lower-case description and omit the final period. Installation sets up the local commit message hook. The `pr-title` workflow checks both the PR title and its commits with the same validator.

## From merge to release

Target `main` for normal changes. Maintainers squash merge PRs, so the PR title becomes the commit subject used in release notes. The nightly workflow checks for Worker changes and a passing `ci-ok`. A maintainer can promote the latest nightly commit to stable. The workflow creates the tags and stamps the version into the Worker. See [releases and channels](../releases/) for stable fixes and release procedures.
