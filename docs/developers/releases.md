# Releases

How ConCurrent gets from `main` to the people who run it. [AGENTS.md](../../AGENTS.md) holds the short rules. This guide holds the model and the steps. The `release` workflow does the work, and `scripts/release.mjs` decides what it publishes.

ConCurrent is one Worker (with the web app bundled as its static assets). Whoever deploys it picks a channel by picking which release to deploy. Ours runs both, see [Where we run it](#where-we-run-it).

## Channels

| Channel | Comes from | When | Version | GitHub Release |
| --- | --- | --- | --- | --- |
| Nightly | `main` | Every day at 20:00 in Madrid, if the app or Worker changed and `ci-ok` passed | `0.3.0-nightly.20261126.57` | Pre-release |
| Stable | A nightly, unchanged | When a maintainer decides | `0.3.0` | Latest |

A nightly carries the number of the next stable release (one minor above the last one), then the date and the run number. By SemVer, `0.3.0-nightly.…` sorts after `0.2.0` and before `0.3.0`.

A stable release is a nightly that people already ran. The workflow publishes the exact commit of the latest nightly. It does not take what `main` holds that day.

Until 1.0.0, stable is the public beta: a minor release may change the API or the settings, and its notes say how. From 1.0.0, stable follows SemVer.

No file in the repository holds a version. The workflow stamps it into the bundle as the `VERSION` binding, and `/healthz` reports it with its channel. The Releases page is the changelog.

## What a release contains

`concurrent-<version>.tar.gz`, the Build Output of `pnpm build` (both the Worker bundle `bundle/index.js` and the compiled web app `assets/index.html`, verified by the release workflow before publishing), `concurrent-<version>.apk` (the signed Android APK, when the app changed and the `ANDROID_KEYSTORE_*` secrets are configured; see [Android](android.md)), plus `news.json` (see [What is new](#what-is-new)), `SHA256SUMS` and build provenance attestations. When the app is the same as in an earlier release of the channel, there is no APK and the notes link to the one that has it. The app carries the web app of its release for the offline panel, and only a change in `apps/android` or in the rules of that panel (`offline.ts` and `hub-device.ts` in `apps/web/src/api`) makes a new one, so any other change of the web app reaches the panel with the next APK.

Two jobs make it, so that no package that we install can write in the repository or sign as us:

- `build` installs the packages, asks for what is new and builds. It can only read, and leaves the files in an artifact of the run.
- `publish` installs nothing. It checks that the files are the ones that `build` left, writes the notes, signs the bundle and the APK, and makes the release. It is the only job that can write, and `scripts/test/workflows.test.mjs` fails when a job that installs packages can.

The release is a draft, which nobody sees and has no tag, until all of its files are in it. After a cut in the middle, **Re-run failed jobs** goes on from where it was, and a draft that was left half done is made again. One that is published is never replaced. The whole run again does not publish a second time what it published.

See [Deploy](../guide/deploy.md) to verify and deploy a release, for the D1 database, the migrations and the secrets, and to update a deployment.

## What is new

The notes of a release say, in this order:

1. How many changes it has, and from how many people.
2. What is new for the people who use ConCurrent, in a few lines, and how many more fixes and improvements there are.
3. The full changelog, folded: the list that GitHub makes of the pull requests, with who made each and who is new.
4. The APK, and how to run your own server.

The app shows the lines of the second part, in both languages, in **Your account**, **What’s new**.

`scripts/news.mjs` writes them in the `release` workflow, before the build. The notes around them are written in `publish`, because GitHub makes the full changelog only for who can write in the repository. It gives a language model, Gemini 4 Neon, the titles of the commits since the release before, the description of each pull request and the words that the app uses, and asks for seven news at most. So **the description of a pull request is what people will read about it**: say there what changes for them, and what stops working. A release with nothing for them has no such lines.

- The model reads what anybody may write in a pull request, so its answer goes out only when it is plain text of the right length. A link, a mention or markup in it throws all of it away.
- It never holds a release back. Without the `GEMINI_API_KEY` secret, as in a fork, or when three tries fail, the changelog stands open and alone.
- It thinks at the level `low`. By default the same question took more than a minute. With `low` it took 20 seconds, and the text was as good.
- `news.json` has what is new in the last 20 releases of the channel that had something to say. Each release takes the one of the release before and adds its own, and the build puts it in the app as `/news.json`.

To correct the lines on GitHub, edit the release. The ones in the app are part of the bundle, so they stay as they are until the next release, which copies `news.json` from the one before: replace that file in the release to correct it there.

## Where we run it

| | Stable | Nightly |
| --- | --- | --- |
| Web | [concurrent.sigterm.vodka](https://concurrent.sigterm.vodka) | [nightly.concurrent.sigterm.vodka](https://nightly.concurrent.sigterm.vodka) |
| Android | `app.concurrent.android` | `app.concurrent.android.nightly`, installable next to the other |
| Accounts and data | Its own | Its own |
| Docs | [docs.concurrent.sigterm.vodka](https://docs.concurrent.sigterm.vodka), from the latest stable tag | [docs.concurrent.sigterm.vodka/nightly](https://docs.concurrent.sigterm.vodka/nightly/), from `main` |

The `deploy` job of the `release` workflow puts each release on the server of its channel: it downloads the published bundle, checks its checksum, applies the migrations, deploys with `scripts/deploy.mjs` and waits for `/healthz` to answer with the version. A fix for an older line is published and not deployed.

Each channel is a GitHub environment, `nightly` or `stable`, with the variables `WORKER_NAME`, `HOST`, `DOMAINS` (when there are more than `HOST`), `D1_ID`, `CLOUDFLARE_ACCOUNT_ID`, `ANDROID_CERT_SHA256` and `CONTACT`, and the secret `CLOUDFLARE_API_TOKEN`. The secrets of the Worker are set once, on the first deploy ([Deploy](../guide/deploy.md)), and later ones keep them. To deploy a release again, run its `deploy` job again.

A nightly shows a dusk sky in the header, a badge and another icon. The Worker adds them when its version is not a stable one, so the bundle that is promoted does not change.

## Branches

| Branch | Holds | Who writes to it |
| --- | --- | --- |
| `main` | The next release. Every PR targets it | PRs, by squash merge |
| `release-X.Y` | Fixes for an older stable line, such as `release-0.3` | Fix PRs, only when needed |

No branch tracks what is released: the tags do. Nobody tags by hand.

GitHub merges nothing into `main` until `ci-ok` and `pr-title` have passed on the last commit of the PR, whoever merges it, and refuses a direct push for the same reason. It is a setting of the branch, not a file. To change it, or the name of one of those jobs, edit both.

## What CI runs

`scripts/ci-plan.sh` decides which suites run, by the files that changed:

| Suite | Runs when this changes |
| --- | --- |
| `check`: types, names, docs, the site and the unit tests of every package. A minute | Anything |
| `worker` | `apps/worker`, `packages` |
| `web` | `apps/web`, `packages/core` |
| `e2e` | `e2e`, `apps/web`, `apps/worker`, `packages`, and the OAuth guide, whose example it runs |
| The three of `android` | `apps/android`, the offline panel and the cases it shares with the web app |

So a PR that only changes the docs runs `check` alone. A change to the checks themselves runs everything, and one to the dependencies everything but Android. A suite that is not needed shows as skipped, and `ci-ok` passes without it.

On `main` it is the same, with two differences. What a PR already tested does not run again when it is merged, as long as it was up to date with `main` and does not touch CI or the dependencies, so a nightly can go out right after. And the comparison is with the last commit there that passed: what failed runs again with every merge until it passes, also when the merge is about something else.

## Publish a nightly

Nothing to do. To publish one now:

```sh
gh workflow run release --ref main -f channel=nightly
```

It publishes nothing when `ci-ok` has not passed on the head of `main` or when nothing shipped (`apps/worker`, `apps/web`, `apps/android`, `packages/*`, root workspace manifests, excluding tests and Markdown docs) changed since the last nightly. To pull a bad nightly, delete its release and tag:

```sh
gh release delete v0.3.0-nightly.20261126.57 --cleanup-tag --yes
```

## Publish a stable release

1. Pick the nightly. The default rule: it has run for seven days with no open issue that blocks it.
2. Run **release** on `main` with `channel` `stable`. Leave `version` empty to publish the version the nightly previews, or type a higher one, such as `1.0.0`:

   ```sh
   gh workflow run release --ref main -f channel=stable
   ```

   Only someone with the admin or maintain role can run it. The plan checks who started the run via the GitHub collaborators permission API.
3. Check that the GitHub Release exists and that `/healthz` of a deployment answers with the version.

## Fix a stable release

A fix usually waits for the next stable release. When it cannot, merge it into `main` first, then:

```sh
git fetch --tags origin
git push origin v0.3.0^{commit}:refs/heads/release-0.3
git switch -c fix-timeout-0.3 origin/release-0.3
git cherry-pick -x <commit in main>
```

Open a PR into `release-0.3`, merge it, and run **release** on `release-0.3` with `channel` `stable`. It publishes `v0.3.1`.

## Commits

Every commit and every PR title is a Conventional Commit: `<type>(<scope>): <description>`, with the type one of `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`, a lower-case description and no trailing period. Breaking changes use `!` before the colon. The `commit-msg` hook (installed by `pnpm install`) and the `pr-title` workflow run the same script, `scripts/check-commit-msg.mjs`. A squash merge turns the PR title into the commit subject, and the release notes list those subjects under [what is new](#what-is-new).
