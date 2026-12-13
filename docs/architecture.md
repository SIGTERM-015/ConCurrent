# Architecture

ConCurrent runs on one Cloudflare Worker. Hono serves the REST API, WebSocket upgrades, release metadata and the compiled web assets. A deployment runs a nightly or stable release. [Releases](releases.md)

## Identity and access

The Worker verifies Clerk session JWTs against the configured issuer and JWKS. Signed guest tokens represent expiring invitations. D1 stores spaces, devices, memberships, per-device grants, invitations and audit events. Owners manage a space. Members and guests see only devices they have permission to view. The API can return an actor's spaces and visible devices without a client selecting a space first.

| Field | Meaning |
| --- | --- |
| `view` | Read device state and request an emergency stop |
| `vibrate`, `sound`, `shock` | Granted output modes. Every mode starts off for an invited member or guest. The owner has all three on their own device |
| `maxIntensity`, `maxDuration` | Maximum intensity (0 to 100) and total duration (seconds) |
| `cooldown` | Minimum seconds between commands |
| `schedule` | Weekly UTC time windows for output |
| `games`, `webhooks` | Permissions reserved for planned integrations |
| `expiresAt` | End of access, required for guests |

Invitation modes default to off. The Worker checks grants on commands and rechecks access during simulated holds. Revoking a guest invitation invalidates its bearer for subsequent use. [Worker API](api.md)

## Device sessions

Each device has a Durable Object that serializes commands and holds, tracks requested and acknowledged state, and broadcasts over WebSocket. Unlinked devices use an in-memory driver. The session persists the hold deadline and the next slice time with the alarm. On renewal it checks the socket, access, heartbeat age and total elapsed hold time. A late alarm can shorten or end a hold. Release and emergency stop discard pending renewals.

The owner of a device can use vibration, sound and shock at any intensity and duration the device and its provider API allow. The Worker adds no cap of its own for the owner. Members and guests are limited by their grant, mode by mode. A hold is sent to a linked device as short renewed pulses, about one second for PiShock and 400 ms for OpenShock, so output ends within one pulse after release or heartbeat loss. An unlinked device uses a simulator. An accepted stop request is a provider acknowledgement. The application has no independent sensor for physical output.

## Connections

Owners store write-only PiShock or OpenShock configuration. Connection and device-link rows use AES-GCM with a key from the Worker secret binding. D1 enforces provider and space boundaries on both sides of each link. A missing link selects the simulator. A credential decryption failure returns an error.

## Web client and planned work

The Spanish Preact web client builds with Vite. Its local demo supports the hold gesture, release, caps and heartbeat loss. The Worker contract and provider adapters have local tests. Production provisioning, end-to-end testing against physical devices, scoped API keys, webhooks, heart-rate input, mini-games and home-screen widgets remain planned.
