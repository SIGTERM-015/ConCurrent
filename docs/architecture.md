# Architecture

ConCurrent runs on one Cloudflare Worker using Hono. Today the Worker serves `/healthz`, which reports its version and channel. A deployment runs either a nightly or a stable release. See [Releases](releases.md).

The rest of this page describes the planned architecture for controlling PiShock and OpenShock devices.

## Identity

Identified members will sign in through [Clerk](https://clerk.com) using Discord, Google, email and password, or passkeys. The Worker will verify the Clerk session token and map its user ID to a member of a space. Clerk will handle passwords.

Guests will use signed, expiring invitations without a Clerk account. A guest link will specify the space, the devices and the guest's limits. The owner will be able to revoke the invitation early.

## Who may do what

A **space** will own devices. Each member will have a grant per device. The planned fields are:

| Field | Meaning |
| --- | --- |
| `view` | See state, battery and the activity feed |
| `vibrate`, `sound`, `shock` | Which modes the member may send |
| `maxIntensity`, `maxDuration` | Maximum intensity (0 to 100) and duration (seconds) |
| `cooldown` | Minimum seconds between two commands |
| `schedule` | Time windows in which the grant is live |
| `games` | May start mini-games that use the device |
| `webhooks` | May create inbound webhooks for it |
| `expiresAt` | When access ends |

An identified member can be granted ongoing access in this design. A guest grant will always have an expiry. Every command will pass through one grant check in the Worker before it reaches a device.

## Planned surfaces

- **Web and Android.** A responsive client installable as a PWA. Home-screen widgets are planned for Android and iOS.
- **REST API.** An OpenAPI description at `/openapi.json` and API keys scoped by grant.
- **MCP server.** Tools for the same operations, with the same grant checks.
- **Webhooks.** Inbound endpoints with a secret and an event-to-command mapping.
- **Heart-rate bands.** Sports band readings as inputs to rules.
- **Mini-games.** Russian roulette and guess the intensity, subject to the player's grant.

## Web client

`apps/web` is the web client, built with Vite and Preact into `apps/web/dist` for the Worker to serve as static assets. It installs as a PWA. The UI is in Spanish.

Working today, without a backend:

- Five screens: Control, Gente, Juegos, Conexiones and Widgets. Widgets previews the planned home-screen widgets.
- The control. Hold the print to send the agreed level and drag up to raise it. Lift to stop. The level meets rising resistance and a hard stop at the other person's cap. A stepper and the keyboard reach the same control with the same cap.
- Honest state. If the device stops answering for 1.5 s, or the browser goes offline, the control freezes on the last acknowledged level and shows when it was acknowledged.
- An in-memory demo client that simulates the cap and the 1.5 s heartbeat deadman. The app uses it when `VITE_API_BASE` is empty.

Planned, written but not yet tested against the Worker:

- The HTTP client for `/api/v1` and the live WebSocket at `/api/v1/devices/:id/live`. The client sends `hold` with the level every 400 ms while held, and `release` on lift. The server sends frames with the requested and acknowledged levels, the acknowledgement time and the link state.
- Clerk sign-in, used when `VITE_CLERK_PUBLISHABLE_KEY` is set. Guest links at `/g/<token>` skip Clerk and send the token as the bearer.

## Safety

The planned remote will keep the emergency stop one tap away and give it priority over other commands. The Worker will enforce caps and cooldowns independently of the client.
