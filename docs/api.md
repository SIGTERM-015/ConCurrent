# Worker API

`GET /openapi.json` describes the REST operations, request/response schemas and bearer authentication. `GET /llms.txt` tells an AI agent how to start with this server and where the docs of its version are. `GET /healthz` reports the release version and channel. `GET /config` returns runtime client configuration (`clerkPublishableKey`, `version`, `channel`) with `Cache-Control: no-store`. The Worker serves the compiled web app for non-API routes.

## Setup

Apply every D1 migration in `apps/worker/migrations/` in filename order.

Runtime settings:

- `CLERK_PUBLISHABLE_KEY`: Clerk publishable key (`pk_test_...` or `pk_live_...`). The Worker derives the issuer (`https://<host>`) and JWKS URL (`https://<host>/.well-known/jwks.json`) from this key.
- `GUEST_TOKEN_SECRET`: secret of at least 32 random bytes used to derive webhook secrets.
- `CREDENTIALS_KEY`: standard base64 encoding of exactly 32 random bytes used for AES-256-GCM encryption of stored connections, device links and the Web Push signing key. Keep it stable across deployments sharing a database; rows encrypted with another key cannot be read.
- `PISHOCK_BASE_URL`, `OPENSHOCK_BASE_URL`: optional test overrides for provider API base URLs (empty in production, where defaults `https://api.pishock.com` and `https://api.openshock.app` are used).
- `CONTACT`: optional email address of whoever runs the server. With it, `/privacy` and `/terms` exist and the app links to them. Without it they answer `404`.
- `ANDROID_CERT_SHA256`: optional comma-separated SHA-256 signing certificate fingerprints for both `app.concurrent.android` and `app.concurrent.android.nightly`, served at `GET /.well-known/assetlinks.json` (returns `404` when unset).

See [Deploy](deploy.md) for deployment steps and `pnpm setup:local` for local development.

## Authentication

REST paths below use the prefix `/api/v1` unless noted otherwise. Authenticate with `Authorization: Bearer <token>` containing one of:

- A **Clerk session JWT** for a signed-in member.
- A **guest or API key token**: `cg_<code>`, or `cg_<code>_<visitor>` with a visitor id of up to 64 letters, digits, `_` or `-` (to tell apart people who share a public link). To create an API key in the app, open **Access → Advanced → + Create key**: the key is `cg_<code>` with its own grant and can be paused or revoked.
- A **per-device key** (`ck_...`), allowlisted to the endpoints for its single device (see [Output, state, keys and stop](#output-state-keys-and-stop)).
- An **integration token** (`co_...`) that a person gave to a program (see [Integrations with OAuth](#integrations-with-oauth)).

Shared wire schemas live in `packages/core/src/contracts.ts`.

## Spaces and devices

- `DELETE /me` deletes everything about the signed-in person: their spaces with every device, connection, invitation and key, their place in the spaces of others, their notifications and their rows in the use log. It stops their devices first, and answers `409 stop_unconfirmed` when one does not confirm it, unless `?force=true`. The account in Clerk is not touched: the web app deletes it next, after Clerk asks for a code.
- `GET /me` returns `{ actor, spaces }` (`MeView`). `actor.expires` is an epoch timestamp in milliseconds.
- `GET /spaces` lists accessible spaces (`Space[]`). `POST /spaces` creates a space (`{ name }`).
- `GET /spaces/{spaceId}`, `PATCH /spaces/{spaceId}` (`{ name }`) and `DELETE /spaces/{spaceId}` read, rename and delete a space.
- `GET /devices` lists every device the actor can view across their spaces (`DeviceView[]`): `id`, `name`, `kind`, `spaceId`, `owner`, `ownerName`, `linked`, `cable`, `shocker`, `paused`, `pausedUntil`, `worn`, `warn`, `told`, `takes`, `online`, `lastUse` and `grant`. `warn` is what the owner asks of everyone else, and `grant.warn` what holds for the caller. `lastUse` is the newest entry of the history below, and `null` for anyone but the owner. Unlinked devices (simulator) and linked PiShock devices report `online: null` (PiShock's HTTP API has no online check); linked owned OpenShock devices report the gateway status (`true` or `false`), and shared OpenShock shockers report `null`. `cable` is `true` while the hub is [on the USB cable of a phone](#hub-on-a-usb-cable). Then `linked` is `true` also without an account, and `online` says whether that phone and its hub are there. `shocker` is the number PiShock gave the shocker, for the owner only, and `null` for a share or without a link.
- `GET /spaces/{spaceId}/devices` lists visible devices in one space (`Device[]`: `id`, `name`, `spaceId`, `kind`).
- `POST /spaces/{spaceId}/devices` registers a new device (`{ name, kind }`, where `kind` is `"pishock"` or `"openshock"`) and returns a `DeviceView`.
- `GET /devices/{deviceId}` returns one `DeviceView` (accepted for members, guests with `view`, and the per-device keys of a notification or a cable for that device).
- `PATCH /devices/{deviceId}` changes any of `name`, `worn`, `paused`, `pausedUntil` and `warn`. `paused` holds back everyone but the owner until it is set to `false`, and `pausedUntil` (ISO 8601 with offset) holds them back until that time; `paused: false` cannot be sent together with `pausedUntil`. With `worn: false`, every command gets `409 not_worn`. `warn` (0 to 86400 seconds, or `null` for none) puts a [short vibration](architecture.md#the-vibration-before-a-shock) before the shocks of everyone but the owner, at most once every that many seconds, and `0` is before every shock.
- `DELETE /devices/{deviceId}` deletes a device.
- `GET /devices/{deviceId}/history` returns what reached the device in the last 30 days, newest first: `{ uses, next }` (`HistoryView`), 50 at a time. Send `next` as `?before=` to read on; it is `null` at the end. Owner only. Each use has `id`, `at`, `who` (`"owner"`, `"member"`, `"guest"` for a public link or `"key"` for an API key), `name` (what the owner called them at that moment, or `null`), `app` (the integration it came through, or `null`), `mode`, `intensity` (the highest it went) and `durationMs` (`null` while it is still held). Refused commands and stops are not in it.

## Members, grants and invitations

- `GET /spaces/{spaceId}/members` lists space members (`Member[]`). `POST /spaces/{spaceId}/members` adds a member (`{ userId, name? }`).
- `GET /spaces/{spaceId}/members/{userId}`, `PATCH /spaces/{spaceId}/members/{userId}` (`{ name }`, string or `null`) and `DELETE /spaces/{spaceId}/members/{userId}` read, rename and remove a member (deleting their grants too).
- `GET /devices/{deviceId}/members` lists space members and webhooks for that device (`DeviceMemberView[]`): `userId`, `name`, `kind` (`"owner"`, `"member"` or `"webhook"`), `grant`, `told`, `takes` and `reachable`. Owner only.
- `GET /devices/{deviceId}/grants` lists grants on a device (`{ userId, grant }[]`).
- `GET /devices/{deviceId}/grants/{userId}`, `PUT /devices/{deviceId}/grants/{userId}` and `DELETE /devices/{deviceId}/grants/{userId}` read, create or replace, and delete one member's grant.
- `POST /devices/{deviceId}/invitations` creates a single-device invitation (or use `POST /spaces/{spaceId}/invitations` for one or more devices) and returns an `InvitationView`. Its `id` is a 12-character code like `K7QF-2M0P-91BC`, and the link to send is `/g/<code>`. Only the owner can issue invitations. Omitted modes default to `false`. `kind: "member"` is a link that one person accepts with their account and keeps. `kind: "guest"` is a public link: anyone who has it gets in without an account until `expiresAt` or until it is revoked. `kind: "key"` is an API key (`cg_<code>`) that cannot be opened as a link.
- `GET /devices/{deviceId}/invitations` lists the invitations that can still be used, `PUT /spaces/{spaceId}/invitations/{invitationId}/grant` changes what one allows, and `DELETE /spaces/{spaceId}/invitations/{invitationId}` revokes it.
- `GET /invitations/{invitationId}` is public (no bearer token required). For `member` and `guest` invitations it returns the owner's name, the kind, the devices and the grant, so the page can say who invites before sign-in. It returns `404` for `kind: "key"`.
- `POST /invitations/{invitationId}/accept` takes a member link into the signed-in account and returns `{ deviceIds }`. The first person to accept keeps it, and anyone else gets `410` with `invitation_used`. It never changes a grant the owner already set for that person, unless that grant has expired.
- Removing a member, changing a grant or revoking a guest invitation stops any active output from that actor and closes their live WebSocket (`4403`).

## Integrations with OAuth

A program made for other people asks each of them for access with OAuth 2.1 instead of a key. The guide for developers, with a complete example, is [OAuth for integrations](../apps/docs/src/content/docs/oauth.md).

- `GET /.well-known/oauth-authorization-server` (RFC 8414), and `GET /.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` (RFC 9728) describe the server. A `401` of `/mcp` points at the last one.
- `POST /oauth/register` registers a program (RFC 7591). A program may instead use as its `client_id` the `https` address of a metadata document that it publishes.
- `GET /oauth/authorize` is the consent screen. PKCE with `S256` is required.
- `POST /oauth/token` exchanges a code, which lasts a minute and works once, or a refresh token. Access tokens (`co_...`) last an hour. A refresh token changes on every use and ends after 60 days without one. Using an old one, or a code twice, ends the authorisation.
- `POST /oauth/revoke` disconnects (RFC 7009).

The scopes are `view`, `vibrate`, `sound` and `shock`. A token reaches `GET /devices`, `/devices/{deviceId}`, `/devices/{deviceId}/state` and `/live`, `/spaces` and `/spaces/{spaceId}/devices`, and `POST /devices/{deviceId}/commands` and `/stop`. Everything else gets `403`.

Anyone who can view a device may authorise an integration on it. What it may do is what its own grant and the current grant of that person both allow, checked on every command. An integration never counts as the owner, so a pause also holds back the ones the owner authorised.

- `GET /devices/{deviceId}/integrations` lists them (`IntegrationView[]`): all of them for the owner, their own for anyone else.
- `PUT /devices/{deviceId}/integrations/{integrationId}/grant` changes what one may do there. Owner only, and never a mode it did not ask for.
- `DELETE /devices/{deviceId}/integrations/{integrationId}` ends it at once, live sockets included. For the person who authorised it that is everywhere. For the owner of the device it is on all the devices of that space.
- `GET` and `POST /oauth/request` are what the consent screen uses, with the session of the person.

## Provider connections and linking

The space owner manages connections under `/spaces/{spaceId}/connections`:

- `POST /spaces/{spaceId}/connections` stores `{ label, account }` (`ConnectionInput`), where `account` is `{ kind: "pishock", username, apiKey }` or `{ kind: "openshock", apiToken }`.
- `GET /spaces/{spaceId}/connections` lists `{ id, kind, label, createdAt, deviceIds }` (`ConnectionView[]`). Credentials are write-only and never returned.
- `DELETE /spaces/{spaceId}/connections/{connectionId}` deletes a connection and unlinks its devices back to the simulator.
- `GET /spaces/{spaceId}/connections/{connectionId}/shockers` lists the shockers visible to that stored connection (`ShockerOption[]`, with `remoteId`, `name`, `shared`, and any `problem` such as `old_firmware` or `paused`).
- `PUT /devices/{deviceId}/link` links a device with `{ connectionId, remoteId }` (`DeviceLink`: `shocker:<id>` or `share:<code>` for PiShock; shocker UUID for OpenShock). In cable mode it answers `409` with `cable_mode`. `DELETE /devices/{deviceId}/link` unlinks it back to the simulator.
- Unlinking a device, deleting a connection, deleting a device or deleting a space attempts to stop active output first; if the provider does not confirm the stop, the endpoint returns `409` with `{ "error": "stop_unconfirmed" }` unless `?force=true` is passed.

## Webhooks and MCP

- Inbound webhooks are managed by the device owner at:
  - `GET /devices/{deviceId}/webhooks` and `POST /devices/{deviceId}/webhooks`
  - `GET /devices/{deviceId}/webhooks/{webhookId}`, `PATCH /devices/{deviceId}/webhooks/{webhookId}` and `DELETE /devices/{deviceId}/webhooks/{webhookId}`
  - `POST /devices/{deviceId}/webhooks/{webhookId}/secret` (rotates the signing secret)
  - Signed events are received at `POST /hooks/{webhookId}` (outside `/api/v1`).
- The Streamable HTTP MCP server listens at `POST /mcp` (outside `/api/v1`) with a Clerk session token or `cg_` token. Per-device keys (`ck_...`) are not accepted on `/mcp`.
- Both route through `DeviceSession` and reach the real linked device (or the simulator if the device is unlinked), subject to the same grant checks and audit log.

## Output, state, keys and stop

`GET /devices/{deviceId}/state` returns the current `StateFrame` for one device over HTTP (accepted for members, guests with `view` and per-device keys for that device).

Per-device keys (`ck_...`) are managed by signed-in members with access to the device (never guests):

- `POST /devices/{deviceId}/keys` accepts `{ name, shot? }` (`shot`: `{ mode, intensity: 1..100, durationMs: 300..15000, otherModes?, warn? } | null`) and returns the plaintext secret once. Creating a key with a shot the creator may not send is refused. Only a SHA-256 hash of the 32-byte random secret is stored in D1.
- With `notice: { push }` instead of a `shot`, the owner makes a key for the notification of a phone. `push` is the endpoint of a Web Push subscription made with the public key of `GET /push-key`. That key may also `GET /devices/{deviceId}` and `PATCH /devices/{deviceId}` to change its pause or set `worn: false`, never `worn: true`, `name` or `warn`. Whenever `PATCH` changes the device, a pause ends, the key is revoked or the device is deleted, the Worker sends an empty push to every phone but the one that asked. It also sends one when somebody uses the device, at most every 10 seconds. Only the push services of browsers are accepted.
- With `cable: { shocker }` instead, the owner makes the key of the phone that has the hub on its [USB cable](#hub-on-a-usb-cable). `shocker` is the number of the shocker in that hub. It replaces any other such key of the device.
- `GET /devices/{deviceId}/keys` lists the caller's own keys for the device, or everybody's keys when the caller is the device owner.
- `DELETE /devices/{deviceId}/keys/{keyId}` revokes a key (allowed for its creator or the device owner).
- `DELETE /devices/{deviceId}/keys/self`, with the per-device key itself, revokes that key. It is how a widget that is removed takes its key with it.
- `POST /b/{key}` (outside `/api/v1`, no `Authorization` header) triggers the fixed `shot` of a per-device key, or sends a stop when the key has no `shot`. The key of a cable gets `403`. Any other HTTP method returns `405` (`Allow: POST`).

A per-device key is allowlisted to `GET /devices/{deviceId}/state`, `POST /devices/{deviceId}/stop`, `DELETE /devices/{deviceId}/keys/self` and (only when created with a `shot`) `POST /devices/{deviceId}/commands` inside that shot (its `mode` or one of its `otherModes`, with intensity and duration not above it). The keys of a notification and of a cable have the extra routes described here, and never `/commands`. Every command runs as the creator through `DeviceSession`, enforcing their current grant, cap, cooldown and schedule, and is recorded in `audit_log`. Keys stop working immediately on revocation or when their creator loses access.

## Notifications while worn

- `GET /push-key` returns the VAPID public key (`{ publicKey }`) a browser needs to subscribe to Web Push from this server.
- `PUT /push` registers a browser Web Push subscription (`{ endpoint, keys: { p256dh, auth }, language }`, where `language` is `"es"` or `"en"`). `DELETE /push` removes it (`{ endpoint }`).
- `PUT /devices/{deviceId}/told/{userId}` and `DELETE /devices/{deviceId}/told/{userId}` let the owner choose whether a member with a grant is told when the owner puts the device on.
- `PUT /devices/{deviceId}/told` with `{ "takes": true | false }` lets that member accept or refuse notifications for that device. `told` and `takes` on `DeviceView`, and `told`, `takes` and `reachable` on `DeviceMemberView`, report the current state (`takes` is `null` until they answer; after a `false`, choosing them again asks again).
- Moving from `worn: false` to `worn: true` notifies members who accepted, except those who are paused or whose grant expired, and nobody while the whole device is paused.

## Commands and pulses

`POST /devices/{deviceId}/commands` accepts `{ mode: "vibrate" | "sound" | "shock", intensity: 0..100, durationMs }` or `{ mode: "stop" }` and returns a `StateFrame`. The space owner is not clamped by a grant (only by device/provider limits). Members and guests are checked and clamped against their grant. Command durations are in milliseconds; grant `maxDuration` and `cooldown` are in seconds; weekly schedule days are UTC (`0` = Sunday, end time exclusive, windows may cross midnight).

A shock may carry `warn`, in seconds: a vibration goes a second before it, at most once every that many seconds, and `0` is always. `grant.warn` does the same without asking, and the one that is more often wins. The answer then comes after the shock has been sent, about a second later, and a stop in between answers `409 cancelled`.

One-shot commands and live holds are both delivered as chains of short pulses:

- **PiShock:** 1000 ms pulses (`minMs: 16`, `renewMs: 1000`) to `POST /Shockers/OperateById/{id}` or `POST /Shockers/OperateByShare/{code}`. PiShock's HTTP API has no documented stop operation; output ends when pulses stop being renewed.
- **PiShock broker:** after the first command the same pulses go to `wss://broker.pishock.com/v2` when it is available. It is faster and has a stop command.
- **OpenShock (experimental):** 1200 ms pulses (`minMs: 300`, `renewMs: 1200`) to `POST /2/shockers/control`, staying within OpenShock's 120 requests/minute per-user limit.

`POST /devices/{deviceId}/stop` is allowed for anyone with `view`, even during a cooldown or outside a schedule. It overtakes queued work and stops output for every actor on the device. On success it returns `200` with a `StateFrame` (`stopUnconfirmed: false`). On a linked device, if the provider refuses or times out after retries, it returns `502` with `{ "error": "stop_failed", "detail": "..." }` and sets `stopUnconfirmed: true` on the session's state frames until a later stop succeeds.

## WebSocket

Upgrade `GET /devices/{deviceId}/live`. Authenticate using either:

1. `Authorization: Bearer <token>` header, or
2. A `bearer.<token>` entry in `Sec-WebSocket-Protocol` (offer `["concurrent.v1", "bearer.<token>"]` from browsers; the server replies with `concurrent.v1` and never echoes the token subprotocol).

Query-string tokens are not accepted.

Client messages (`LiveMessage`):

- `{"type":"hold","level":20,"mode":"vibrate"}`: start or renew a hold, or change its level (`mode`: `vibrate`, `sound` or `shock`, default `vibrate`). Send at most 10 a second. Level `0` during a hold is a rest: the device goes quiet and the hold continues with the next level. `warn` is the same as in a command. `forMs`, in the message that begins the hold, ends it by itself after that long, counted from the shock when a vibration goes first.
- `{"type":"release"}`: end the caller's hold.
- `{"type":"ready"}`: keep the connection to the provider open while a control is in view or the device is worn. Send it every 20 seconds. It has no answer and sends nothing to the device.
- `{"type":"auth","token":"<new-token>"}`: refresh the socket's bearer token before it expires.

Emergency stops are sent over HTTP with `POST /api/v1/devices/{deviceId}/stop`, not over the WebSocket.

Holds end on release, after 1500 ms without a heartbeat, on loss of access, or when the grant's `maxDuration` is reached. A hold interrupted by the server requires `release` before the next `hold` on that socket. The server closes the socket with `4401` when the token expires and `4403` when access is revoked.

Server state frames (`StateFrame`) include `type: "state"`, `simulated`, `mode`, `requestedLevel`, `acknowledgedLevel`, `lastAckAt` (epoch ms or `null`), `stopUnconfirmed`, `busy` and `warning`. `busy` is true while someone else is using the device. The owner may still take over; anyone else is refused with `busy`. `warning` is true from the vibration that goes before a shock until the shock, with both levels at 0.

## Hub on a USB cable

A device is in cable mode exactly while it has a key made with `cable`. Everything for it goes through the phone with that key and nothing through PiShock, also while the phone is out of reach: then a command gets `502 send_failed`. Making the key or revoking it ends what is running, whether or not the stop is confirmed.

That key may do what every per-device key may, and also `GET /devices/{deviceId}`, `PATCH /devices/{deviceId}` with `worn`, `paused` and `pausedUntil`, and upgrade `GET /devices/{deviceId}/cable`. Every other key and person gets `403` there. The token goes in `Authorization`, not in a subprotocol.

The phone keeps the socket open for as long as the hub is ready, so an open socket is what `online: true` means. A second one replaces the first (`1000`).

- The server sends orders (`CableOrder`): `{"type":"pulse","n":7,"mode":"vibrate","intensity":20,"ms":1000,"at":1767225600000}` and `{"type":"stop","n":8}`. `n` counts the orders of that socket, `ms` is never above 1000, and `at` is the clock of the server. A pulse replaces the one before. A stop does not wait for the answer to anything.
- The first message on each socket is `{"type":"clock","at":1767225600000}`, which has no answer. A pulse that took over 1500 ms longer than the quickest message was held back by the network, and the phone refuses it. The opening counts too: when it took that long, the phone opens another socket. So a pulse is never more than about 3 seconds old, and not more than 1.5 once a message arrived quickly.
- `{"type":"access"}` tells the phone to read the device again. It has no answer.
- The phone answers each order with `{"n":7,"ok":true}` (`CableAnswer`), `ok: false` when the hub did not take it. Any other message closes the socket (`1008`).
- An order without an answer in 1500 ms fails and closes the socket (`1011`). The phone opens another one if it is still there. If the last stop was not confirmed, the first order on it is a stop.
- When the key is revoked or replaced, or the device is deleted, the socket closes with `4403`, and a later upgrade gets `401`.

People on the live sockets get `{"type":"access"}` when the phone comes or goes, which means to read the device again.

## Verification

Automated tests run against local Miniflare (D1, Durable Objects, WebSockets) and local fake provider servers (`e2e/providers.mjs`, `e2e/clerk.mjs`). No automated test touches real hardware. The PiShock driver is used with real hardware. OpenShock support is experimental and has only been tested against a stand-in of its API.
