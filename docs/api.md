# Worker API

`GET /openapi.json` describes the REST operations, request/response schemas, and bearer authentication. `GET /healthz` reports the release version and channel. `GET /config` returns runtime client configuration (`clerkPublishableKey`, `version`, `channel`) with `Cache-Control: no-store`. The Worker serves the compiled web app for non-API routes.

## Setup

Apply every D1 migration in `apps/worker/migrations/` in filename order.

Runtime settings:

- `CLERK_PUBLISHABLE_KEY` — Clerk publishable key (`pk_test_...` or `pk_live_...`). The Worker derives the issuer (`https://<host>`) and JWKS URL (`https://<host>/.well-known/jwks.json`) from this key.
- `GUEST_TOKEN_SECRET` — secret of at least 32 random bytes used to derive webhook secrets.
- `CREDENTIALS_KEY` — standard base64 encoding of exactly 32 random bytes used for AES-256-GCM encryption of stored connections and device links. Keep it stable across deployments sharing a database; rows encrypted with another key cannot be read.
- `PISHOCK_BASE_URL`, `OPENSHOCK_BASE_URL` — optional test overrides for provider API base URLs (empty in production, where defaults `https://api.pishock.com` and `https://api.openshock.app` are used).
- `CONTACT` — optional email address of whoever runs the server. With it, `/privacy` and `/terms` exist and the app links to them. Without it they answer `404`.
- `ANDROID_CERT_SHA256` — optional comma-separated SHA-256 signing certificate fingerprints for `app.concurrent.android`, served at `GET /.well-known/assetlinks.json` (returns `404` when unset).

See [Deploy](deploy.md) for deployment steps and `pnpm setup:local` for local development.

## Discover and share devices

REST paths below use the prefix `/api/v1`. Authenticate with `Authorization: Bearer <token>` containing a Clerk session JWT or the guest token of a public link: `cg_<code>`, or `cg_<code>_<visitor>` with any id of up to 64 letters, digits, `_` or `-`. The visitor id tells apart people who share the link. To make a key for a program, open **Access**, **API**, **+ Create key** in the app: the key is `cg_<code>`, with its own permissions, and it can be paused or revoked. Shared wire schemas live in `packages/core/src/contracts.ts`.

- `DELETE /me` deletes everything about the signed-in person: their spaces with every device, connection, invitation and key, their place in the spaces of others, their notifications and their rows in the use log. It stops their devices first, and answers `409 stop_unconfirmed` when one does not confirm it, unless `?force=true`. The account in Clerk is not touched: the web app deletes it next, after Clerk asks for a code.
- `GET /me` returns `{ actor, spaces }` (`MeView`). `actor.expires` is an epoch timestamp in milliseconds.
- `GET /devices` lists every device the actor can view across their spaces (`DeviceView[]`): `id`, `name`, `kind`, `spaceId`, `grant`, `owner`, `online`, `linked`, and `connectionId`. Simulators report `online: true`; linked PiShock devices report `online: null` (PiShock's HTTP API has no online check); linked owned OpenShock devices report the gateway status (`true`/`false`), and shared OpenShock shockers report `null`.
- `PATCH /devices/{deviceId}` changes any of `name`, `worn`, `paused` and `pausedUntil`. `paused` holds back everyone but the owner until it is set to `false`, and `pausedUntil` (ISO 8601) does it until then. With `worn: false` every command gets `409 not_worn`.
- `GET /devices/{deviceId}/members` lists space members with their `grant` and `owner` flag (`DeviceMemberView[]`). Owner only.
- `POST /devices/{deviceId}/invitations` creates a single-device invitation (or use `POST /spaces/{spaceId}/invitations` for one or more devices) and returns an `InvitationView`. Its `id` is a code like `K7QF-2M0P-91BC`, and the link to send is `/g/<code>`. Only the owner can issue invitations. Omitted modes default to `false`. `kind: "member"` is a link that one person accepts with their account and keeps. `kind: "guest"` is a public link: anyone who has it gets in without an account, until `expiresAt` or until it is revoked.
- `GET /devices/{deviceId}/invitations` lists the links that can still be used, `PUT /spaces/{spaceId}/invitations/{invitationId}/grant` changes what one allows, and `DELETE /spaces/{spaceId}/invitations/{invitationId}` revokes it.
- `GET /invitations/{invitationId}` is public. It returns the owner's name, the kind, the devices and the grant, so the page can say who invites before sign-in.
- `POST /invitations/{invitationId}/accept` takes a member link into the signed-in account and returns `{ deviceIds }`. The first person to accept keeps it, and anyone else gets `410` with `invitation_used`. It never changes a grant the owner already set for that person, unless that grant has expired.
- Removing a member, changing a grant, or revoking a guest invitation stops any active output from that actor and closes their live WebSocket (`4403`).

## Provider connections and linking

The space owner manages connections under `/spaces/{spaceId}/connections`:

- `POST /spaces/{spaceId}/connections` stores `{ kind, label, config }` (`ConnectionInput`). PiShock connections take `{ username, apiKey }`; OpenShock connections take `{ apiToken }`.
- `GET /spaces/{spaceId}/connections` lists `{ id, kind, label, createdAt, deviceIds }` (`ConnectionView[]`) — credentials are write-only and never returned.
- `GET /spaces/{spaceId}/connections/{connectionId}/shockers` lists the shockers visible to that stored connection (`ShockerOption[]`, with `remoteId`, `name`, `shared`, and any `problem` such as `old_firmware` or `paused`).
- `PUT /devices/{deviceId}/link` links a device with `{ connectionId, remoteId }` (`DeviceLink`: `shocker:<id>` or `share:<code>` for PiShock; shocker UUID for OpenShock). `DELETE /devices/{deviceId}/link` unlinks it back to the simulator.
- Unlinking a device, deleting a connection, deleting a device, or deleting a space attempts to stop active output first; if the provider does not confirm the stop, the endpoint returns `409` with `{ "error": "stop_unconfirmed" }` unless `?force=true` is passed.

## Webhooks and MCP

- Inbound webhooks are managed by the device owner at `/api/v1/devices/{deviceId}/webhooks` and receive signed events at `POST /hooks/{webhookId}`.
- The Streamable HTTP MCP server listens at `POST /mcp` with the same bearer token as `/api/v1/*`.
- Both route through `DeviceSession` and reach the **real linked device** (or the simulator if the device is unlinked), subject to the same grant checks and audit log.

## Output, state, keys and stop

`GET /devices/{deviceId}/state` returns the current `StateFrame` for one device over HTTP (accepted for members, guests with `view`, and per-device keys for that device).

Per-device keys (`ck_...`) are managed by signed-in members with access to the device (never guests):

- `POST /devices/{deviceId}/keys` accepts `{ name, shot? }` (`shot`: `{ mode, intensity: 1..100, durationMs: 300..15000, otherModes? } | null`) and returns the plaintext secret once. Creating a key with a shot the creator may not send is refused. Only a SHA-256 hash of the 32-byte random secret is stored in D1.
- With `notice: { push }` instead of a `shot`, the owner makes a key for the notification of a phone. `push` is the endpoint of a Web Push subscription made with the public key of `GET /push-key`. That key may also `GET` the device, and `PATCH` its pause or `worn: false`, never `worn: true` or `name`. Whenever `PATCH` changes the device, a pause ends, the key is revoked or the device is deleted, the Worker sends an empty push to every phone but the one that asked. Only the push services of browsers are accepted.
- `PUT` and `DELETE /devices/{deviceId}/told/{userId}` choose whether a member with a grant is told when the owner puts the device on. A person takes those notifications with `PUT /push` (a Web Push subscription and `language`, `es` or `en`) and leaves with `DELETE /push`. `told` in a device, and `told` and `reachable` in its members, say how it stands. Going from `worn: false` to `worn: true` sends them, except to people who are paused or whose permission expired, and to nobody while the whole device is paused. Nobody is told before they say yes with `PUT /devices/{deviceId}/told` and `{ "takes": true }`. The device shows them `told` and `takes`, which is `null` until they answer. After a no, choosing them again asks again.
- `GET /devices/{deviceId}/keys` lists the caller's own keys for the device, or everybody's keys when the caller is the device owner.
- `DELETE /devices/{deviceId}/keys/{keyId}` revokes a key (allowed for its creator or the device owner).

A per-device key is allowlisted to `GET /devices/{deviceId}/state`, `POST /devices/{deviceId}/stop`, and (only when created with a `shot`) `POST /devices/{deviceId}/commands` inside that shot (its `mode` or one of its `otherModes`, intensity and duration not above it). Every command runs as the creator through `DeviceSession`, enforcing their current grant, cap, cooldown, and schedule, and is recorded in `audit_log`. Keys stop working immediately on revocation or when their creator loses access.

`POST /devices/{deviceId}/commands` accepts `{ mode: "vibrate" | "sound" | "shock", intensity: 0..100, durationMs }` and returns a `StateFrame`. The space owner is not clamped by a grant (only by device/provider limits). Members and guests are checked and clamped against their grant. Command durations are in milliseconds; grant `maxDuration` and `cooldown` are in seconds; weekly schedule days are UTC (`0` = Sunday, end time exclusive, windows may cross midnight).

One-shot commands and live holds are both delivered as chains of short pulses:

- **PiShock:** 1000 ms pulses (`minMs: 16`, `renewMs: 1000`) to `POST /Shockers/OperateById/{id}` or `POST /Shockers/OperateByShare/{code}`. PiShock's HTTP API has no documented stop operation; output ends when pulses stop being renewed.
- **PiShock broker:** after the first command the same pulses go to `wss://broker.pishock.com/v2` when it is available. It is faster and has a stop command.
- **OpenShock:** 1200 ms pulses (`minMs: 300`, `renewMs: 1200`) to `POST /2/shockers/control`, staying within OpenShock's 120 requests/minute per-user limit.

`POST /devices/{deviceId}/stop` is allowed for anyone with `view`, even during a cooldown or outside a schedule. It overtakes queued work and stops output for every actor on the device. On success it returns `200` with a `StateFrame` (`stopUnconfirmed: false`). On a linked device, if the provider refuses or times out after retries, it returns `502` with `{ "error": "stop_failed", "detail": "..." }` and sets `stopUnconfirmed: true` on the session's state frames until a later stop succeeds.

## WebSocket

Upgrade `GET /devices/{deviceId}/live`. Authenticate using either:

1. `Authorization: Bearer <token>` header, or
2. A `bearer.<token>` entry in `Sec-WebSocket-Protocol` (offer `["concurrent.v1", "bearer.<token>"]` from browsers; the server replies with `concurrent.v1` and never echoes the token subprotocol).

Query-string tokens are not accepted.

Client messages (`LiveMessage`):

- `{"type":"hold","level":20,"mode":"vibrate"}` — start or renew a hold, or change its level (`mode`: `vibrate`, `sound`, or `shock`, default `vibrate`). Send at most 10 a second. Level `0` during a hold is a rest: the device goes quiet and the hold continues with the next level.
- `{"type":"release"}` — end the caller's hold.
- `{"type":"ready"}` — keep the connection to the provider open while a control is in view or the device is worn. Send it every 20 seconds. It has no answer and sends nothing to the device.
- `{"type":"stop"}` — emergency stop for everyone on the device.
- `{"type":"auth","token":"<new-token>"}` — refresh the socket's bearer token before it expires.

Holds end on release, after 1500 ms without a heartbeat, on loss of access, or when the grant's `maxDuration` is reached. A hold interrupted by the server requires `release` before the next `hold` on that socket. The server closes the socket with `4401` when the token expires and `4403` when access is revoked.

Server state frames (`StateFrame`) include `type: "state"`, `simulated`, `mode`, `requestedLevel`, `acknowledgedLevel`, `lastAckAt` (epoch ms or `null`), `stopUnconfirmed` and `busy`, which is true while someone else is using the device. The owner may still take over; anyone else is refused with `busy`.

## Verification

Automated tests run against local Miniflare (D1, Durable Objects, WebSockets) and local fake provider servers (`e2e/providers.mjs`, `e2e/clerk.mjs`). No automated test touches real hardware. The PiShock driver is used with it, the OpenShock driver not yet.
