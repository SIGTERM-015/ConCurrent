<h1 align="center">ConCurrent</h1>
<p align="center"><b>Control, shared.</b><br>A beautiful remote for PiShock and OpenShock devices, on a single Cloudflare Worker.</p>

<p align="center">
  <a href="https://github.com/SIGTERM-015/ConCurrent/actions/workflows/ci.yml"><img alt="ci" src="https://github.com/SIGTERM-015/ConCurrent/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/SIGTERM-015/ConCurrent/releases"><img alt="release" src="https://img.shields.io/github/v/release/SIGTERM-015/ConCurrent?include_prereleases&label=release"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

> **Status: early development.** The Worker skeleton, the release pipeline and the docs are in place. The app is being built.

## Planned app features

- **A comfortable remote.** One-thumb control with presets, live feedback and an emergency stop that always wins.
- **Sharing with real granularity.** Invite identified members with permanent access, or guests with an expiring link. Per shocker, you set the modes, the maximum intensity and duration, the cooldown, the time windows and the expiry.
- **Integrations.** Inbound webhooks, an OpenAPI REST API, an MCP server and heart-rate bands, all passing through the same permission check.
- **Games.** Russian roulette and guess the intensity, always inside the limits of whoever plays.
- **Web and Android.** A PWA with home-screen widgets.
- **Sign-in with [Clerk](https://clerk.com).** Discord, Google, email and password, and passkeys.

## Channels

There is one Worker. You choose **nightly** or **stable** by choosing which [release](https://github.com/SIGTERM-015/ConCurrent/releases) you deploy. Nightlies are built from `main` every night. A stable release is a nightly that people already ran, promoted unchanged. See [docs/releases.md](docs/releases.md).

## Develop

Needs Node 22 and pnpm 11. The Worker is built and deployed with the [Cloudflare CLI](https://developers.cloudflare.com/cf/) (`cf`).

```sh
pnpm install
pnpm test
pnpm dev       # cf dev
pnpm build     # cf build
```

Every commit and PR title follows [Conventional Commits](https://www.conventionalcommits.org). `pnpm install` installs the hook that checks it.

## Docs

[Documentation site](https://sigterm-015.github.io/ConCurrent/) · [Architecture](docs/architecture.md) · [Releases](docs/releases.md) · [Contributor rules](AGENTS.md)

## License

[AGPL-3.0](LICENSE)
