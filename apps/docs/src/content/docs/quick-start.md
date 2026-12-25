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
pnpm dev
```

`pnpm setup:local` is idempotent: it writes local random values for `GUEST_TOKEN_SECRET` and `CREDENTIALS_KEY` to `apps/worker/.dev.vars` (preserving any values you already set) and applies every D1 migration in `apps/worker/migrations/` to the local database used by `cf dev`.

To enable Clerk sign-in in local development, export `CLERK_PUBLISHABLE_KEY=pk_test_...` before starting `pnpm dev` (or build the web app first with `pnpm build`). Without Clerk configured, `GET /config` returns `clerkPublishableKey: null`, and the web app still offers its offline `?demo` mode.

## 2. Check the endpoints

Open the local address printed by `cf dev`:

- `GET /healthz` returns the version and release channel:

  ```json
  {"ok":true,"name":"concurrent","version":"0.0.0-dev","channel":"dev"}
  ```

- `GET /config` returns `{ "clerkPublishableKey": ..., "version": "0.0.0-dev", "channel": "dev" }`.
- `GET /openapi.json` returns the OpenAPI document for `/api/v1/*`.

## Next steps

- Ready to host your own instance? Follow the [Deploy guide](../deploy/).
- Explore the [Worker API](../api/), [MCP server](../mcp/), or [Inbound webhooks](../webhooks/).
- See what is built and what remains planned on the [roadmap](../roadmap/).
