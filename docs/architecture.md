# Architecture

ConCurrent is one Cloudflare Worker (Hono) that fronts PiShock and OpenShock devices. A deployment runs one build, either a nightly or a stable one: see [Releases](releases.md).

## Identity

Identity is [Clerk](https://clerk.com). Sign-in methods are switched on in the Clerk dashboard, not in code: Discord, Google, email with password, and passkeys. The Worker never stores a password. It verifies the Clerk session JWT on every request and maps the Clerk user id to a member of a space.

Guests are not Clerk users. An invitation is a signed, expiring token in a link. It carries the space, the shockers and the limits the guest gets, and it can be revoked before it expires.

## Who may do what

A **space** owns shockers. Every member holds a grant per shocker. A grant is data, never a role name:

| Field | Meaning |
| --- | --- |
| `view` | See state, battery and the activity feed |
| `vibrate`, `sound`, `shock` | Which modes the member may send |
| `maxIntensity`, `maxDuration` | Hard caps, 0 to 100 and seconds |
| `cooldown` | Minimum seconds between two commands |
| `schedule` | Time windows in which the grant is live |
| `games` | May start mini-games that use the shocker |
| `webhooks` | May create inbound webhooks for it |
| `expiresAt` | The grant ends by itself |

A guest link is a grant with an `expiresAt` that nobody has to remember to revoke. Every command is checked against the grant in one place, before it reaches a device, whatever its origin: the app, a webhook, the API, the MCP server, a game or a heart-rate rule.

## Surfaces

- **Web app and Android.** One responsive client, installable as a PWA, with Android home-screen widgets.
- **REST API.** Described by an OpenAPI document served at `/openapi.json`. API keys carry a grant like any member.
- **MCP server.** The same operations as tools, with the same grant checks.
- **Webhooks.** An inbound endpoint with a secret and a payload mapping, such as a tip event to a 2 s vibration at 30%.
- **Heart-rate band.** Readings from a band feed rules such as "above 140 bpm, vibrate".
- **Mini-games.** Russian roulette and guess the intensity, always inside the grant of whoever plays.

## Safety

The emergency stop is always one tap away and always wins. Caps and cooldowns live in the Worker, so a client cannot raise them.
