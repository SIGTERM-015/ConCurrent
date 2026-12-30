# Contributing

Thank you for wanting to help. You do not need a shocker, a Cloudflare account or to know the whole project, and you do not need to write code. Write in English or Spanish. Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

## Ways to help

- **Something does not work.** [Open an issue](https://github.com/SIGTERM-015/ConCurrent/issues) with what you did, what happened and what you expected. Say the version (it is at `/healthz` of the server), the browser or phone, and the brand and firmware of the hub. Take out keys, links and the names of other people. What a hub prints over USB has your Wi-Fi password in it, so never paste that.
- **You have an idea.** Open an issue that says what you want to do and cannot, before how it should look.
- **You have hardware that we do not.** OpenShock over the network, the Lite hub and the shockers of other brands have never been tried on real devices. So has a heart-rate band. Tell us how it went, also when it went well.
- **You see colours differently.** The palettes for it were made with simulations, and nobody who needs them has tried them.
- **You want to change the code or the docs.** Go on reading. The issues with [good first issue](https://github.com/SIGTERM-015/ConCurrent/labels/good%20first%20issue) are a place to start.

**A security problem does not go in an issue.** Write to [concurrent@sigterm.vodka](mailto:concurrent@sigterm.vodka). Somebody may be wearing what it reaches.

## Your first pull request

1. For something small, go ahead. For something large, or that changes how the app looks or works, open an issue first, so that you do not work on what may not go in.
2. Fork the repository and make a branch:

   ```sh
   gh repo fork SIGTERM-015/ConCurrent --clone
   cd ConCurrent
   git switch -c my-change
   ```

3. [Run it](#run-it-on-your-computer), change it, and write a test that fails without your change.
4. [Run the checks](#run-the-checks) of what you touched. CI runs all of them.
5. Bring [the docs](#edit-the-docs) up to date in the same pull request.
6. [Open it](#prepare-a-pull-request) against `main`. If it is your first one here, a maintainer has to start the checks.

Keep each pull request to one thing. The [rules of the repository](../AGENTS.md) are short, and are the same for people and for agents. **Never test on somebody who does not know:** the simulator is enough for almost everything, and a real shocker goes on the table and not on a body.

What you send is published under the licence of the project, [AGPL-3.0](../LICENSE).

## Run it on your computer

You need Node 22+ and pnpm 11, and no Cloudflare account, shocker or Clerk. Devices without a way to a hub use the built-in simulator. From the root of the repository:

```sh
pnpm install --frozen-lockfile
pnpm setup:local
pnpm --filter @concurrent/web build
pnpm dev
```

`pnpm setup:local` is idempotent: it writes local random values for `GUEST_TOKEN_SECRET` and `CREDENTIALS_KEY` to `apps/worker/.dev.vars` (preserving any values you already set) and applies every D1 migration in `apps/worker/migrations/` to the local database used by `cf dev`. Building `@concurrent/web` first gives `cf dev` the compiled web app to serve at `/`.

To enable Clerk sign-in in local development, add `CLERK_PUBLISHABLE_KEY=pk_test_...` to `apps/worker/.dev.vars` before starting `pnpm dev`. Without Clerk configured, `GET /config` returns `clerkPublishableKey: null`, `/` displays **Clerk is not set up**, and `/?demo` opens the offline demo mode without an account.

At the address that `cf dev` prints, `GET /healthz` answers with `"version":"0.0.0-dev"` and `GET /openapi.json` with every operation of the API.

## Run the checks

CI runs these too, each only when a PR changes something that it tests ([which ones](developers/releases.md#what-ci-runs)):

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
pnpm test:browser
```

The test suite (`pnpm test`) covers `@concurrent/core`, `@concurrent/drivers`, `@concurrent/integrations`, `@concurrent/worker`, `@concurrent/web`, release planning, local setup, commit subjects, the local fake provider and Clerk harness in `e2e/`, and this docs site (both versions, plus an internal link check). `pnpm test:browser` needs Chromium (`pnpm --filter @concurrent/e2e exec playwright install chromium`). It drives the web app on its own (including accessibility checks), and then the built Worker and web app together with fake providers: sign in, link, hold, stop and invite. The root `pnpm build` builds the web app first, builds the Worker with `cf build`, and fails if either `bundle/index.js` or `assets/index.html` is missing. For the Android app, CI runs Gradle lint, unit tests, APK builds and instrumented tests on an emulator.

When a test begins to read a file of another folder, add it to its suite in `scripts/ci-plan.sh`. A test of that script fails while it is missing. CI splits the slow suites over several machines. When a new test file takes more than some 20 seconds, add it to the list in `apps/worker/vitest.config.ts` or `apps/web/vite.config.ts`, so that it starts first.

To run one browser test, build the web app and name the file:

```sh
cd apps/web
pnpm exec vite build
SHOTS=/tmp/shots pnpm exec vitest run browser/people.test.mjs
```

`SHOTS` is optional, and keeps a picture of each screen.

## The interface

How the app looks and speaks, and why. The code is in `apps/web/src`: `screens` has the screens, `ui` the pieces that they share, `control` what happens under the finger. The Android widgets follow the same rules.

### Words

- **Labels, not explanations.** Nothing on a screen says what a control is for or how it works. When a label is not enough, the label is wrong. Say too little rather than too much: it can be added later.
- What did go wrong is said, once, with what to do next. So is what somebody has to know at that moment, such as `Offline mode`, in as few words as that.
- The state of the device is said once. In Control the light beside its name says who is using it, the stamp on the print why it cannot be used, and the line under the print what there is to know. With nothing wrong the line is empty. `Control.tsx` has one function for each.
- Every text is in Spanish and English, side by side, with `t(es, en)`. If you only know one of them, write the other as well as you can and say so in the pull request. Names in the code are in English.
- Shock is one more mode. It has a colour and a symbol of its own, and no warning or extra step around it.

### Screens

- Something with steps, or with a list of its own, is a screen with an address and a way back. A sheet over the screen is for one short choice or to confirm something that cannot be undone.
- A screen that Control does not draw goes in `apps/web/src/screens/later.ts`, so that the page opens without it. What Control needs of such a screen goes in a file of its own, or the whole screen comes along. Something that would be lost if the page loaded again says so with `useStay` ([why](developers/architecture.md#what-the-page-loads-and-new-versions)).
- Few things at once. What is seldom used goes one level down, folded or on its own screen, and a symbol is enough for what everybody knows.
- What cannot be undone is not beside what is done every day, nor looks like it. **Sign out** is at the end of **Your account**, and **Delete account** is in its **Profile**, in crimson.
- What works for one device works for several: inviting, permissions, and one finger on the print, where the level is relative to the maximum of each.
- What the app can find out by itself, it does not ask. Whoever sets up a hub does not have to know what a radio number is.

### Pieces

Look in `apps/web/src/ui` before writing something that can be tapped. A row of a list, a line to type, a switch, a list to choose from, a number, a time, a day, a box to tick, a sheet, the head of a screen, and what is said when something loads or goes wrong are there already. A piece that a second screen needs moves there.

The first class that a file of `ui` gives to an HTML tag is the name of its piece. `apps/web/src/ui/pieces.test.ts` fails when a screen writes that class by hand, and says which file has the piece. It does not see a copy with a class name of its own. Buttons are not pieces: `action`, `plain` and `quiet` are enough.

What a tap makes or saves goes through `useSaving` (`ui/saving.ts`), which lets a second quick tap do nothing and keeps what went wrong. When it leads to another screen it answers `true`, and the button stays busy until that screen is there.

The lists, dates, times and numbers of the browser are not used. They look different on each system, and none is like the rest of the app.

### Colours

They are variables in `apps/web/src/styles.css`, light and dark.

- **Red-orange is for shock** and for nothing else (`--hot`, `--print-hot`).
- **How strong is how much ink there is,** never another colour. A dry print sends nothing.
- **Trouble is crimson** (`--bad`), so that nobody takes it for a shock, and always has words with it.
- No colour says something alone.

**Your account** has **Colours**, in **Accessibility**, for who sees them differently. `cvd` keeps shock apart from the rest for protanopia, deuteranopia and tritanopia, whole or partial. One palette does it for the three, so there is one choice. `achroma` is for who sees no colour, and there the print of a shock is also torn. Only the inks of Control change. `apps/web/src/ui/sight.test.ts` measures every pair of colours as each of those eyes sees it, in light and dark, and `apps/web/browser/sight.test.mjs` does it on the print as it is drawn. These are simulations: nobody who is colour-blind has tried them yet.

### The print

`apps/web/src/ui/ink.ts` draws it, on the same thread that reads the finger, so what it costs is felt.

- It is worked out once, a few rows at a time while the page waits for the server, and each ink is painted when nothing else happens. Without that, the first drawing on a slow phone takes most of a second.
- Each line of it moves on its own, so a frame is a strip for every three pixels. Only what will have ink is drawn, and the edge where the ink fades is an image made once: a gradient on each frame cost as much as all the strips.
- Putting the pixels together in JavaScript was tried. In Chromium it wins a little without a graphics card, and takes about five times longer with one that is emulated. None of this was measured on a phone.
- Before changing it, draw the same states with the old file and the new one, in light and dark and with Shock, and compare the pixels.

### The sky of a nightly

A nightly has a sky in its header. The drawings are in `apps/web/art`, and `apps/web/scripts/icons.mjs` and `apps/web/scripts/aurora.mjs` make the pictures of them.

- A picture takes 4 bytes of memory for each pixel, whatever its file weighs, so each sky is there in the sizes in which it is drawn (`apps/web/scripts/skies.mjs`): a phone, a phone on its side, and the rest by how dense the screen is. `apps/web/browser/sky.test.mjs` fails when one has more pixels than it shows, or fewer.
- The aurora is not downloaded until somebody chose it or touches the moon.

### For everybody

- `apps/web/browser/a11y.test.mjs` opens every main screen on a phone and on a desktop, with the WCAG 2.2 AA rules of axe. A new screen goes in one of its chapters. Each chapter begins from nothing, and a screen that does not open is noted and does not hide the ones after it.
- The keyboard does what the finger does: Space and Enter hold the print, and the arrows move the level.
- With `prefers-reduced-motion` nothing moves that does not have to.

## Edit the docs

**A change is done when the docs say what is true after it, in the same PR.** [`AGENTS.md`](../AGENTS.md) has a table with which document goes with what, for people and for agents. Three checks help:

- `node scripts/check-docs.mjs`, which `pnpm test` runs, fails when a page names a file, a heading or a button that is gone, or when there is Markdown out of its place.
- The tests of the Worker fail when `docs/developers/api.md` lacks a route, or a page names one that is gone.
- A `feat` or a `fix` that changes no docs fails in its PR. When they stay true as they are, say why in the description, in a line that begins with `Docs: `. For example, `Docs: the guide never said how long it waits`.

The docs are the files in `docs`, and **each file is a page of the site**. The site reads them where they are, so there is nothing to copy: what GitHub shows and what the site shows is the same text. `docs/guide` is for whoever uses ConCurrent or has a server of their own, and says nothing about the code. `docs/developers` is for whoever builds on it or changes it.

- Before you make a page, look for the one where it belongs. No other folder has Markdown, except `README.md`, `AGENTS.md` and `CLAUDE.md` at the root.
- `CONTRIBUTING.md` and `CODE_OF_CONDUCT.md` are not inside `docs/developers` because GitHub only shows them from the top of `docs`. On the site they are with the other pages for developers.
- `docs/README.md` is the first page and the list of the others, with one line about each. The sidebar and `llms.txt` come from it, and the build fails when a page is missing there.
- Links go from file to file, such as `[Architecture](developers/architecture.md)`, and the site turns them into its own. Use only what GitHub shows too.
- A diagram is a `mermaid` block. The site draws it when it is built, and one that goes from left to right (`flowchart LR`) goes down on a phone.
- To send people to our server, link to the stable one, `https://concurrent.sigterm.vodka`. On the nightly site that link leads to the nightly server. A line that links to both stays as it is.

The site has two versions. Nightly is built from `main` on every merge. Stable is built from the tag of the latest stable release, so a page there changes with the next one. `DOCS_CHANNEL` and `DOCS_STABLE` in `apps/docs/site.mjs` pick which one a build is. Every page is also published as Markdown for agents, with `llms.txt` as the index. A page that moves goes in `MOVED`, in the same file, so that its old address still leads to it.

The site takes its look from the app. After changing the fingerprint in `apps/web/src/ui/ink.ts`, run `node apps/web/scripts/docs-art.mjs`.

## Prepare a pull request

Use a Conventional Commit subject for each commit and the PR title, for example `docs: explain guest invitations`. Use a lower-case description and omit the final period. Installation sets up the local commit message hook. The `pr-title` workflow checks both the PR title and its commits with the same validator, and that the docs go with the change. A PR goes in only when `pr-title` and `ci-ok` are green.

Say in the description what changes for whoever uses it and how you tried it, with a picture when it can be seen. [What people read about a release](developers/releases.md#what-is-new) comes from there. Commits, titles and descriptions do not name an AI model or tool as an author, and the same check refuses that.

## From merge to release

Target `main` for normal changes. Maintainers squash merge PRs, so the PR title becomes the commit subject used in release notes. The nightly workflow checks for changes to anything that ships (`apps/worker`, `apps/web`, `apps/android`, `packages/*`, root workspace manifests, excluding tests and Markdown) and a passing `ci-ok`. A maintainer can promote the latest nightly commit to stable. The workflow creates the tags and stamps the version into the Worker. See [Releases](developers/releases.md) for stable fixes and release procedures.
