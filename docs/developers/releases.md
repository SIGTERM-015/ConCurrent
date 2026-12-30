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

A new Durable Object goes out in a release before the one that uses it, or nobody can go back from it: Cloudflare takes no Worker without a Durable Object that the server has.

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

The `deploy` job of the `release` workflow puts each release on the server of its channel: it downloads the published bundle, checks its checksum, that this workflow signed it and that it has that version in it, applies [the migrations](#migrations), deploys with `scripts/deploy.mjs` and waits for `/healthz` to answer with the version. A fix for an older line is published and not deployed.

Each channel is a GitHub environment, `nightly` or `stable`, with the variables `WORKER_NAME`, `HOST`, `DOMAINS` (when there are more than `HOST`), `D1_ID`, `CLOUDFLARE_ACCOUNT_ID`, `ANDROID_CERT_SHA256` and `CONTACT`, and the secret `CLOUDFLARE_API_TOKEN`. The secrets of the Worker are set once, on the first deploy ([Deploy](../guide/deploy.md)), and later ones keep them. To deploy the latest release again, run its `deploy` job again. For an earlier one, [go back to it](#go-back-to-a-release): the plan does not see a `deploy` job that ran again, so the next nightly would undo it.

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

It publishes nothing when `ci-ok` has not passed on the head of `main` or when nothing shipped (`apps/worker`, `apps/web`, `apps/android`, `packages/*`, root workspace manifests, excluding tests and Markdown docs) changed since the last nightly. After somebody [went back](#go-back-to-a-release), only a nightly that is published by hand comes out.

## Publish a stable release

1. Pick the nightly. The default rule: it has run for seven days with no open issue that blocks it.
2. Run **release** on `main` with `channel` `stable`. Leave `version` empty to publish the version the nightly previews, or type a higher one, such as `1.0.0`:

   ```sh
   gh workflow run release --ref main -f channel=stable
   ```

   Only someone with the admin or maintain role can run it. The plan checks who started the run via the GitHub collaborators permission API.
   GitHub says that the token of a run cannot tag a commit whose workflows are not the ones of `main`. We have not seen it happen, but when a file in `.github/workflows` changed after the latest nightly, publish another nightly first.
3. Check that the GitHub Release exists and that `/healthz` of a deployment answers with the version.

## Go back to a release

When a release is bad, put an earlier one of the same channel on its server again:

```sh
gh workflow run release --ref main -f channel=nightly -f back_to=v0.3.0-nightly.20261125.56
```

For stable, `-f channel=stable -f back_to=v0.3.0`, which takes the admin or maintain role. It publishes nothing and builds nothing: it takes the bundle that was published through the same `deploy` job, with the scripts of its own commit. It waits for a release that is under way.

The plan refuses a tag of the other channel. It also refuses a release from before a Durable Object that the latest one of the channel has, because Cloudflare rejects a Worker without a class that the server has. So each new one moves the limit: with `HubSession` it is `v0.1.0-nightly.20261229.41`, the first that has it.

**After going back, no nightly comes out by itself.** What was bad is still in `main`, and only a person knows when it no longer is. Meanwhile the evening run ends with a notice that says so, and the bad nightly cannot be promoted. When `main` is good again, [publish a nightly by hand](#publish-a-nightly), and the evening ones go on from there. If the release was not bad after all, go to it with `back_to` too, and the next nightly by hand does the rest.

The plan knows it by the name of the run, `release nightly back to v…`, in the list of runs of the workflow: the last one that ended well, when no nightly came out after it. A run that failed does not count, so run it again until it ends well. Deleting that run on GitHub forgets it.

What going back does not undo:

- **The database.** D1 keeps its new schema and everything that was written or deleted. That is why [a migration](#migrations) has to leave the Worker of before working. D1 can go back to a moment too (`cf d1 time-travel`), but that loses all that people did since, and nobody has tried it here.
- **The Android app.** It is a file apart that people installed. It stays, and the app goes on telling others about the newest one while its release is on GitHub.
- **The docs.** The site shows the ones of the latest stable release, not of the one that is on the server.
- **The release on GitHub.** Whoever has a server of their own can still download it. To take it away from them, delete it after going back, with `gh release delete <tag> --cleanup-tag --yes`. That alone changes nothing on our servers. And without going back first, the next nightly publishes the same commit again, because the tag was what said that it was out.

Going back has only been tried without a server: the plan, the checks of the bundle and a dry run of the deploy.

## Migrations

They are in `apps/worker/migrations`, and `deploy` applies them before the new Worker goes up. So **the Worker of before runs on the new schema**: for some seconds in every deploy, and for as long as it takes after going back.

- Adding is safe: a table, or a column that may be null or has a default.
- What takes away or changes goes in two releases. The first stops using it, and a later one, once nobody would go back to before the first, has the `DROP`, the `RENAME` or the `DELETE`.
- When the Worker of before can live with it, say why in the migration, in a line that begins with `-- Old Worker: `. For example, `-- Old Worker: it reads revoked keys as ended, so it refuses them too`.
- A new unique index, or a value that the old code does not know, can break it as well.

`scripts/test/migrations.test.mjs` fails when a migration from `0026` on has a `DROP`, a `RENAME`, a `DELETE`, an `UPDATE` or a `REPLACE` without that line. It only sees that the line is there, not that it is true.

There is no second step of migrations after `/healthz` answers. The later release is that step, and one in the same deploy would still leave the Worker of before without its data after going back.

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
