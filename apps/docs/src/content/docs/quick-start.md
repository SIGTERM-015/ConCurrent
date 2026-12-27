---
title: Quick start
description: Set up local secrets and D1 migrations, run the Worker locally, and verify its endpoints.
---

You can run ConCurrent locally against Miniflare without a Cloudflare account or a physical shocker. Unlinked devices run on the built-in simulator.

## 1. Install and set up local state

Use Node 22+ and pnpm 11. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm setup:local
pnpm --filter @concurrent/web build
pnpm dev
```

`pnpm setup:local` is idempotent: it writes local random values for `GUEST_TOKEN_SECRET` and `CREDENTIALS_KEY` to `apps/worker/.dev.vars` (preserving any values you already set) and applies every D1 migration in `apps/worker/migrations/` to the local database used by `cf dev`. Building `@concurrent/web` first gives `cf dev` the compiled web app to serve at `/`.

To enable Clerk sign-in in local development, add `CLERK_PUBLISHABLE_KEY=pk_test_...` to `apps/worker/.dev.vars` before starting `pnpm dev`. Without Clerk configured, `GET /config` returns `clerkPublishableKey: null`, `/` displays **Clerk is not set up**, and `/?demo` opens the offline demo mode without an account.

## 2. Check the endpoints

Open the local address printed by `cf dev`:

- `GET /healthz` returns the version and release channel:

  ```json
  {"ok":true,"name":"concurrent","version":"0.0.0-dev","channel":"dev"}
  ```

- `GET /config` returns `{ "clerkPublishableKey": ..., "version": "0.0.0-dev", "channel": "dev" }`.
- `GET /openapi.json` returns the OpenAPI document for `/api/v1/*`.

## Next steps

- Just want to use the app? Start with [Adding a device](../using/devices/).
- Ready to host your own instance? Follow the [Deploy guide](../deploy/).
- Explore the [Worker API](../api/), [MCP server](../mcp/) or [Inbound webhooks](../webhooks/).
- See what is built on the [roadmap](../roadmap/).
