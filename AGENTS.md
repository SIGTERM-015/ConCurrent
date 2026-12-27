# ConCurrent

A shared remote for PiShock and OpenShock devices, on one Cloudflare Worker. Architecture: [docs/architecture.md](docs/architecture.md). Releases: [docs/releases.md](docs/releases.md). To use a ConCurrent server instead of changing its code: [For agents](https://docs.concurrent.sigterm.vodka/agents.md).

## Rules

- **pnpm only.** `pnpm install`, `pnpm test`, `pnpm typecheck`, `pnpm build`.
- **`cf`, not wrangler.** Dev, build and deploy go through the Cloudflare CLI (`cf dev`, `cf build`, `cf deploy`). The Worker is configured in `apps/worker/cloudflare.config.ts`.
- **One codebase, two channels.** Nightly and stable are the same Worker code, released twice and each deployed on its own with its own database, Clerk instance and Android app. What tells them apart comes from the version, never from a branch or a flag in the build.
- **Conventional Commits** for every commit and PR title. The `commit-msg` hook rejects anything else. Never bypass it.
- **No AI attribution** in commits, PRs, comments or docs.
- **Squash merge** PRs into `main`. Nobody tags by hand: the `release` workflow does.
- **Every command passes one grant check** before it reaches a device, whatever its origin.
- **Identity is Clerk.** Guests are signed invitation tokens, not Clerk users.
- No file holds a version. The release stamps it into the `VERSION` binding.
