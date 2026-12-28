<p align="center">
  <a href="https://concurrent.sigterm.vodka"><img alt="ConCurrent. Wrapped around your finger. A better control UI for PiShock and OpenShock." src="docs/images/cover.webp" width="100%"></a>
</p>

<p align="center">
  <a href="https://github.com/SIGTERM-015/ConCurrent/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/SIGTERM-015/ConCurrent/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/SIGTERM-015/ConCurrent/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/SIGTERM-015/ConCurrent?include_prereleases&label=release&color=421d37"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-a84423"></a>
</p>

<p align="center">
  <a href="https://concurrent.sigterm.vodka"><b>Open the app</b></a> ·
  <a href="https://concurrent.sigterm.vodka/?demo"><b>Try the demo</b></a> ·
  <a href="https://github.com/SIGTERM-015/ConCurrent/releases"><b>Get it for Android</b></a> ·
  <a href="https://docs.concurrent.sigterm.vodka/"><b>Documentation</b></a>
</p>

ConCurrent is a remote for PiShock and OpenShock (experimental) devices. You hold a fingerprint and slide to change the intensity, and you decide who else can do it, how strong and for how long. It works in the browser and on Android, in English and Spanish, and you can host it yourself on a single Cloudflare Worker.

The demo needs no account and no device.

## One finger

<p align="center">
  <img alt="Holding the print sends vibration at 52%" src="docs/images/control.webp" width="32%">
  <img alt="A wave rhythm between 10 and 40%" src="docs/images/rhythm.webp" width="32%">
  <img alt="Roulette, one of six sends 40% for one second" src="docs/images/games.webp" width="32%">
</p>

- **Several ways to touch.** Slide, rings, tap, random and rhythms, with vibration, sound or shock.
- **Your pulse.** A Bluetooth heart-rate band can drive the print, in browsers with Web Bluetooth.
- **Games.** Roulette, and guess the level.
- **Several devices at once** under the same finger, each up to its own limit.

## Shared on your terms

<p align="center">
  <img alt="The list of people with access, each with a switch" src="docs/images/access.webp" width="36%">
  &nbsp;&nbsp;
  <img alt="The limits of one person: modes, intensity and time" src="docs/images/limits.webp" width="36%">
</p>

- **Invite people** with an account, or send a public link that needs none.
- **Limits for each person.** Modes, intensity, continuous time, wait between uses, weekly schedule and expiry. Or no limits at all.
- **A vibration before a shock**, every time or only before the first in a while. The owner can require it from everyone, or from one person, or leave it up to each.
- **A switch for each person**, and a pause for everyone.
- **Worn or not.** Nothing is sent while you are not wearing it, and you choose who gets a notification when you put it on.
- **History.** Who used your device in the last 30 days, with what, how strong and for how long.

## On every screen

<p align="center">
  <img alt="ConCurrent on a desktop browser" src="docs/images/desktop.webp" width="88%">
</p>

<p align="center">
  <img alt="The Android widget in the light theme" src="docs/images/widget-day.webp" width="43%">
  &nbsp;
  <img alt="The Android widget in the dark theme" src="docs/images/widget-night.webp" width="43%">
</p>

- **Android app** with a home-screen widget that sends without opening the app, and a notification to pause or take it off that says who used it last. [Download the APK](https://github.com/SIGTERM-015/ConCurrent/releases) or read [how it works](docs/android.md).
- **Hub on a USB cable.** Plug a PiShock hub into your Android phone and it runs through the phone, with the screen off and without internet too. [How it works](https://docs.concurrent.sigterm.vodka/android-widgets/).
- **iPhone button** through Apple's Shortcuts, for the home screen, the Action button or Siri.
- **Installable web app**, light and dark.

## Build on it

Create a key in **Access → Advanced → API** and send your first command:

```sh
curl https://concurrent.sigterm.vodka/api/v1/devices/$DEVICE_ID/commands \
  -H "Authorization: Bearer $CONCURRENT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"mode":"vibrate","intensity":20,"durationMs":1000}'
```

| | |
| --- | --- |
| **REST API** | Described by [`/openapi.json`](https://concurrent.sigterm.vodka/openapi.json). [Guide](docs/api.md) |
| **AI agents** | [Start here](https://docs.concurrent.sigterm.vodka/agents/), or give them [`llms.txt`](https://docs.concurrent.sigterm.vodka/llms.txt) |
| **MCP server** | `POST /mcp`, for AI assistants. [Guide](https://docs.concurrent.sigterm.vodka/mcp/) |
| **Webhooks** | Signed events from a stream alert or a home automation. [Guide](https://docs.concurrent.sigterm.vodka/webhooks/) |

## How it works

```mermaid
flowchart LR
  app[Web and Android] --> check
  api[REST API] --> check
  mcp[MCP] --> check
  hooks[Webhooks] --> check
  check{Grant check} --> session[Device session]
  session --> pishock[PiShock]
  session --> openshock[OpenShock]
  session --> sim[Simulator]
```

Every command passes the same permission check, whatever sent it, and one Durable Object per device decides what goes out. Provider credentials are encrypted and never returned. More in [Architecture](docs/architecture.md).

The PiShock driver is used with real hardware. OpenShock support is experimental and has only been tested against a stand-in of its API, so reports from OpenShock owners are welcome in [Issues](https://github.com/SIGTERM-015/ConCurrent/issues).

## Run your own

You need Node 22+ and pnpm 11. Without a linked device, everything runs on a built-in simulator.

```sh
git clone https://github.com/SIGTERM-015/ConCurrent.git
cd ConCurrent
pnpm install
pnpm setup:local   # local secrets and database
pnpm --filter @concurrent/web build
pnpm dev
```

To put it on your own Cloudflare account, follow the [deploy guide](docs/deploy.md). Releases come in two channels, **nightly** and **stable**, explained in [Releases](docs/releases.md).

## Contributing

Start with the [contributing guide](https://docs.concurrent.sigterm.vodka/contributing/) and the [repository rules](AGENTS.md). `pnpm test` runs the tests, and `pnpm --filter @concurrent/web readme` takes the app screenshots on this page again.

## License

[AGPL-3.0](LICENSE). ConCurrent is an independent project, not affiliated with PiShock or OpenShock.
