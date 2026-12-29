# ConCurrent

Wrapped around your finger. A better control UI for PiShock and OpenShock, on one Cloudflare Worker.

You hold a fingerprint and slide to change the intensity, and you decide who else can do it, how strong and for how long. People you invite sign in with an account and need no device of their own, and a public link needs no account. Whatever sends a command, from the app to an AI assistant, passes the same check of what it may do.

To try it without an account or a device, open the [demo](https://concurrent.sigterm.vodka/?demo).

PiShock is used with real hardware, and so is a hub with OpenShock on a USB cable. With [ConCurrent Bridge](guide/bridge.md), a hub with OpenShock has your ConCurrent server as its own over Wi-Fi, without OpenShock.app. The bridge and OpenShock.app are experimental and have only been tested against stand-ins.

## Guide

### Use it

- [Adding a device](guide/devices.md): Sign in, add a PiShock or OpenShock device over Wi-Fi or USB, use your own OpenShock server, or try the app without hardware.
- [ConCurrent Bridge](guide/bridge.md): Connect a hub with OpenShock straight to your ConCurrent server over Wi-Fi: what it is, what it needs and how to set it up.
- [Controlling a device](guide/control.md): Modes, ways of touching the print, rhythms, heart-rate bands, several devices at once, USB or Wi-Fi, and the history.
- [Mini-games](guide/mini-games.md): Roulette and Guess, and who may play them.
- [Sharing access](guide/sharing.md): Invite people to one device or to several, set general and per-device limits, pause one person or everyone, and share public links.
- [Wearing a device](guide/wearing.md): Mark a device worn or taken off, pause for ten minutes, keep an Android notification, and tell chosen people when you put it on.
- [Android app and phone buttons](guide/android.md): Install the Android app, add home-screen widgets, plug a hub into a phone or a computer, update the app, and make an iPhone button.

### Host it

- [Deploy ConCurrent](guide/deploy.md): Run your own on Cloudflare Workers with D1, secrets and Clerk, and keep it updated.

## Developers

### Build on it

- [For agents](developers/agents.md): How an AI agent connects to ConCurrent, sends its first command, reads refusals and finds these docs as Markdown.
- [Worker API](developers/api.md): REST endpoints, authentication, provider connections, WebSocket live control and a hub on a USB cable.
- [MCP server](developers/mcp.md): Let an AI agent use the remote through the Model Context Protocol, inside the grant of the person it acts for.
- [OAuth for integrations](developers/oauth.md): Make a program that other people connect to their devices, without asking them for an API key.
- [Inbound webhooks](developers/webhooks.md): Let another service send signed events that become device commands, inside the webhook's own grant.

### Change it

- [Contributing](CONTRIBUTING.md): Report a problem, try it on your hardware or send a change: how to run it, the rules of its interface, the checks and the pull request.
- [Code of conduct](CODE_OF_CONDUCT.md): How we treat each other here, and where to report a problem.
- [Architecture](developers/architecture.md): The design of ConCurrent: identity, grants, device sessions, pulses and safety.
- [PiShock and OpenShock](developers/drivers.md): What each one takes over the network and over a USB cable, and how we know it.
- [Android app](developers/android.md): How the app, its widgets, its notification and the hub on its cable work, and how to build and sign it.
- [Releases](developers/releases.md): How nightly and stable releases are made, verified, deployed and fixed.
