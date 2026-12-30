# ConCurrent

A shared remote for PiShock and OpenShock devices, on one Cloudflare Worker. To use a ConCurrent server instead of changing its code: [For agents](https://docs.concurrent.sigterm.vodka/developers/agents.md).

## Where things are

| Folder | What it has | Read first |
| --- | --- | --- |
| `docs` | Every page of the docs site: `docs/guide` for whoever uses ConCurrent or hosts it, `docs/developers` for whoever builds on it or changes it | [The list](docs/README.md) |
| `apps/worker` | The API, the device sessions, OAuth, MCP and webhooks, on Hono, D1 and Durable Objects | [Architecture](docs/developers/architecture.md), [API](docs/developers/api.md) |
| `apps/web` | The app, in Preact. The Android app and the Worker both carry it | [The interface](docs/CONTRIBUTING.md#the-interface) |
| `apps/android` | The Android app: widgets, the notification, the hub on a cable, the offline panel | [Android](docs/developers/android.md) |
| `apps/docs` | What makes a site of `docs` | [Edit the docs](docs/CONTRIBUTING.md#edit-the-docs) |
| `packages/core` | The shapes on the wire, the grant check and the rules that more than one of the others needs | [Architecture](docs/developers/architecture.md) |
| `packages/drivers` | PiShock and OpenShock over the network | [PiShock and OpenShock](docs/developers/drivers.md) |
| `packages/integrations` | The MCP tools and the signature and rules of webhooks | [MCP](docs/developers/mcp.md), [webhooks](docs/developers/webhooks.md) |
| `e2e` | The built Worker and web app together, with fake providers | [Run the checks](docs/CONTRIBUTING.md#run-the-checks) |
| `scripts` | Build, release, local set-up and the checks of commits and docs | [Releases](docs/developers/releases.md) |

## Rules

- **pnpm only.** `pnpm install`, `pnpm test`, `pnpm typecheck`, `pnpm build`.
- **`cf`, not wrangler.** Dev, build and deploy go through the Cloudflare CLI (`cf dev`, `cf build`, `cf deploy`). The Worker is configured in `apps/worker/cloudflare.config.ts`.
- **One codebase, two channels.** Nightly and stable are the same Worker code, released twice and each deployed on its own with its own database, Clerk instance and Android app. What tells them apart comes from the version, never from a branch or a flag in the build.
- **Conventional Commits** for every commit and PR title. The `commit-msg` hook rejects anything else. Never bypass it.
- **No AI attribution** in commits, PRs, comments or docs.
- **The description of a PR is what people read about it.** [What is new](docs/developers/releases.md#what-is-new) in the app and in the release notes is written from there, so say what changes for them and what stops working.
- **Squash merge** PRs into `main`. Nobody tags by hand: the `release` workflow does.
- **A piece of the screen comes from `apps/web/src/ui`.** `ui/pieces.test.ts` says which one when a screen writes it by hand.
- **A migration leaves the Worker of before working.** It runs on the new schema in every deploy and after going back. [Migrations](docs/developers/releases.md#migrations) says how, and a quick test asks for a note.
- **Every command passes one grant check** before it reaches a device, whatever its origin.
- **Identity is Clerk.** Guests are whoever has the code of a public link, not Clerk users.
- **A rule that two programs need is written once,** in `packages/core`. What the web and the Android app each have to write is held together by the cases in `packages/core/test/cases`, which both run.
- **What a hub prints never leaves the program that reads it.** It has Wi-Fi passwords in clear. Not in a log, an error, a test, a commit or a chat.
- **No test touches a real device.** Somebody may be wearing it.
- No file holds a version. The release stamps it into the `VERSION` binding.
- **Code, routes, keys and file names are in English.** What people read is in both languages, inside `t(es, en)`. `scripts/check-names.mjs` fails on a Spanish name.

## Keep the docs true

A change is done when the docs say what is true after it, **in the same PR**. Look for what you changed in all of `docs`, not only in the page of the table, and take out what is no longer so.

| You changed | Bring up to date |
| --- | --- |
| Something that people see or tap | Its page in `docs/guide`, and the pictures when they show it (`pnpm --filter @concurrent/web readme`) |
| How to deploy, a secret, a setting of the server | `docs/guide/deploy.md` |
| A route, a field, an error or a limit of the API | `docs/developers/api.md`, and `agents.md`, `mcp.md`, `oauth.md` or `webhooks.md` beside it when they tell it |
| Permissions, sessions, pulses, ways to a hub, what is stored | `docs/developers/architecture.md` |
| What we know of a hub or a provider | `docs/developers/drivers.md`, with how we know it |
| The Android app | `docs/developers/android.md` |
| How the interface looks, speaks or is put together, the local set-up, the tests | `docs/CONTRIBUTING.md` |
| Releases or CI | `docs/developers/releases.md` |
| What ConCurrent can do | `README.md` |
| A folder, a rule or a way of working | This file |

- **No new Markdown files.** Each file of `docs` is a page of the site and each page is a file there, so what you have to say goes in the page where it belongs. Notes, plans and reports do not go in the repository. A new page is for a subject that has none, and it goes in the list of `docs/README.md`.
- **The guide is for people who use it.** What only matters to whoever reads the code goes in `docs/developers`.
- Say each thing in one place and link to it from the others.
- Write down what the code cannot say: why it is like that, what was seen on real hardware, what was tried and did not work. A decision that lives only in a chat is lost.
- Say what is not tested or not known.

`pnpm test:quick` fails when the docs name a file, a heading or a button that is gone, or when there is Markdown out of its place, and the Worker tests when the API page lacks a route. A `feat` or a `fix` that changes no docs fails in its PR, until the description has a line that begins with `Docs: ` and says why they stay true.
