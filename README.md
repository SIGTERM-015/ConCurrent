<h1 align="center">ConCurrent</h1>
<p align="center"><b>Wrapped around your finger.</b><br>A better control UI for PiShock and OpenShock, on a single Cloudflare Worker.</p>

<p align="center">
  <a href="https://github.com/SIGTERM-015/ConCurrent/actions/workflows/ci.yml"><img alt="ci" src="https://github.com/SIGTERM-015/ConCurrent/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/SIGTERM-015/ConCurrent/releases"><img alt="release" src="https://img.shields.io/github/v/release/SIGTERM-015/ConCurrent?include_prereleases&label=release"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

## What works today

- **Remote control.** A Preact PWA in Spanish and English, served from the Worker with one-thumb control in six ways (drag, rings, tap, random, rhythms, and the pulse of a Bluetooth heart-rate band), live WebSocket state, and several devices at once under one finger. A stop overtakes queued work and ends output for every actor on the device.
- **Sharing with grants.** Spaces, Clerk sign-in (Discord, Google, email with password, and passkeys), public guest links without an account, and per-device grants (modes, intensity and duration caps, cooldown, weekly UTC schedule, and expiry).
- **PiShock and OpenShock drivers.** Encrypted write-only provider connections in D1, shocker listing, and device linking. Unlinked devices run on a built-in simulator; linked devices send short renewed pulses to the provider API. Neither driver has been tested on physical hardware yet.
- **Integrations.** OpenAPI REST API (`/openapi.json`, `/api/v1/*`), Streamable HTTP MCP server (`/mcp`), and signed inbound webhooks (`/hooks/*`), all behind the same grant check and device session.
- **Android app.** A signed APK whenever the app changes, with a home-screen widget that shows a device, stops it, and sends one shot you chose, without opening the app. See [Android](docs/android.md).
- **Mini-games.** Roulette and guess the level, played on the print with the mode and limits you already have.
- **iPhone button.** An address for Apple's Shortcuts app that sends one shot you chose, or stops, from the home screen, the Action button or Siri.

## Quick start

Needs Node 22+ and pnpm 11.

```sh
pnpm install
pnpm setup:local   # generates local secrets in apps/worker/.dev.vars and applies D1 migrations
pnpm dev           # starts the Worker locally with cf dev
```

For a full build (web app + Worker bundle + asset check) and tests:

```sh
pnpm build
pnpm test
```

## Deploy

Choose **nightly** or **stable** by picking which [GitHub Release](https://github.com/SIGTERM-015/ConCurrent/releases) you deploy. See [docs/deploy.md](docs/deploy.md) for Cloudflare login, D1 migrations, secrets, Clerk setup, and updating.

## Docs

[Documentation site](https://sigterm-015.github.io/ConCurrent/) · [Deploy](docs/deploy.md) · [Architecture](docs/architecture.md) · [Worker API](docs/api.md) · [Releases](docs/releases.md) · [Contributor rules](AGENTS.md)

## License

[AGPL-3.0](LICENSE)
