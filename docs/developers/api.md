# Worker API

`GET /openapi.json` describes the REST operations, request/response schemas and bearer authentication. `GET /llms.txt` tells an AI agent how to start with this server and where the docs of its version are. `GET /healthz` reports the release version and channel. `GET /config` returns runtime client configuration (`clerkPublishableKey`, `version`, `channel`) with `Cache-Control: no-store`. The Worker serves the compiled web app for non-API routes.

## Setup

Apply every D1 migration in `apps/worker/migrations/` in filename order.

Runtime settings:

- `CLERK_PUBLISHABLE_KEY`: Clerk publishable key (`pk_test_...` or `pk_live_...`). The Worker derives the issuer (`https://<host>`) and JWKS URL (`https://<host>/.well-known/jwks.json`) from this key.
- `GUEST_TOKEN_SECRET`: secret of at least 32 random bytes used to derive webhook secrets and to find links and keys by their code. With another one, every link and key ends. With fewer than 32 characters nothing is signed with it: making a link or a key, making a webhook, giving it another secret and calling it answer `503 signing_unavailable`, and the log of the Worker says which secret is too short. [Links and keys from before](architecture.md#links-and-keys-from-before) go on working.
- `CREDENTIALS_KEY`: standard base64 encoding of exactly 32 random bytes used for AES-256-GCM encryption of stored connections, device links, the codes of links and keys, and the Web Push signing key. Keep it stable across deployments sharing a database; rows encrypted with another key cannot be read.
- `PISHOCK_BASE_URL`, `OPENSHOCK_BASE_URL`: optional test overrides for provider API base URLs (empty in production, where defaults `https://api.pishock.com` and `https://api.openshock.app` are used).
- `CONTACT`: optional email address of whoever runs the server. With it, `/privacy` and `/terms` exist and the app links to them. Without it they answer `404`.
- `ANDROID_CERT_SHA256`: optional comma-separated SHA-256 signing certificate fingerprints for both `app.concurrent.android` and `app.concurrent.android.nightly`, served at `GET /.well-known/assetlinks.json` (returns `404` when unset).

See [Deploy](../guide/deploy.md) for deployment steps and `pnpm setup:local` for local development.

## Authentication

REST paths below use the prefix `/api/v1` unless noted otherwise. Authenticate with `Authorization: Bearer <token>` containing one of:

- A **Clerk session JWT** for a signed-in member. It is only good at the address of the page that got it: its `azp` has to be the origin of the request, unless Clerk left it out ([why](architecture.md#identity-and-access)).
- An **API key**: `cc_sk_<code>`, for one or more devices of a space, with its own grant. It can be paused or revoked. To create one in the app, open **Integrations** in **Access** and tap **Create key**.
- A **guest token**: `cg_<code>`, or `cg_<code>_<visitor>` with a visitor id of up to 64 letters, digits, `_` or `-` (to tell apart people who share a public link).
- A **per-device key** (`ck_...`), allowlisted to the endpoints for its single device (see [Output, state, keys and stop](#output-state-keys-and-stop)).
- An **integration token** (`co_...`) that a person gave to a program (see [Integrations with OAuth](#integrations-with-oauth)).

Shared wire schemas live in `packages/core/src/contracts.ts`.

## Spaces and devices

- `DELETE /me` deletes everything about the signed-in person: their spaces with every device, connection, invitation and key, their place in the spaces of others, their notifications and their rows in the use log. The use log goes first, in parts, and then the rest at once. When it fails on the way the account is still there, and asking again ends the same. It stops their devices first, and answers `409 stop_unconfirmed` when one does not confirm it, unless `?force=true`. The account in Clerk is not touched: the web app deletes it next, after Clerk asks for a code.
- `GET /me` returns `{ actor, spaces, warn }` (`MeView`). `actor.expires` is an epoch timestamp in milliseconds. For a link or a key, `actor.id` is the `id` of the invitation. `warn` is the general [vibration before a shock](architecture.md#the-vibration-before-a-shock) of the signed-in person, and `null` when they have none and for any other actor.
- `PATCH /me` with `{ warn }` (0 to 86400 seconds, or `null` for none) sets it, for the shocks of everyone else on each device of theirs without one of its own, also those added later. It returns the `MeView`. Members only.
- `GET /spaces` lists accessible spaces (`Space[]`). `POST /spaces` creates a space (`{ name }`).
- `PATCH /spaces/{spaceId}` (`{ name }`) and `DELETE /spaces/{spaceId}` rename and delete a space. Its devices go with it, and their history.
- `GET /devices` lists every device the actor can view across their spaces (`DeviceView[]`): `id`, `name`, `kind`, `spaceId`, `owner`, `ownerName`, `linked`, `ways`, `online`, `shocker`, `paused`, `pausedUntil`, `worn`, `warn`, `ownWarn`, `told`, `takes`, `lastUse` and `grant`. `warn` is what the owner asks of everyone else on that device, and `grant.warn` what holds for the caller. For the owner, `ownWarn` says whether `warn` is of that device alone (`true`, also when it is `null`) or the general one of `GET /me` (`false`). It is always `false` for anyone else. `lastUse` is the newest entry of the history below, and `null` for anyone but the owner. `ways` lists how its hub is reached, USB first: `[{ "way": "usb", "online": true }, { "way": "wifi", "online": null }]`. `usb` is there while the device has a key for a [USB cable](#hub-on-a-usb-cable), and online while a phone or computer with one has the hub ready. `wifi` is there while an account is linked. Its `online` is `null` for PiShock, whose HTTP API has no online check, and for shared OpenShock shockers, and the gateway status for own OpenShock shockers. OpenShock counts each question, so the lists of devices do not ask it: there it is what was found out in the last minute, or `null`. `GET /devices/{deviceId}` does ask, at most every 20 seconds while the hub is there. `linked` is `true` when there is any way, and without one the device is the simulator. The `online` of the device is `true` when one of its ways is online, `false` when all are offline, and `null` otherwise. `shocker` is the number of the shocker in its hub, for the owner only: the one of its PiShock account, or else the one of its [cable keys](#hub-on-a-usb-cable). It is `null` when neither says it.
- `GET /spaces/{spaceId}/devices` lists visible devices in one space (`Device[]`: `id`, `name`, `spaceId`, `kind`).
- `POST /spaces/{spaceId}/devices` registers a new device (`{ name, kind }`, where `kind` is `"pishock"` or `"openshock"`) and returns a `DeviceView`. It needs no account: with a [key for a cable](#output-state-keys-and-stop) it is `linked`, with USB as its one way.
- `PATCH /spaces/{spaceId}/worn` with `{ on, off }`, two lists of device ids, puts several devices on and takes others off. It does all of them or, when one is not in that space, none (`404 device_not_found`). For each one it is the same as `worn` below, and the people who are told get one notification for all. It returns those devices (`DeviceView[]`). Owner only.
- `GET /devices/{deviceId}` returns one `DeviceView` (accepted for members, guests with `view`, and the per-device keys of a notification or a cable for that device).
- `PATCH /devices/{deviceId}` changes any of `name`, `kind`, `worn`, `paused`, `pausedUntil`, `warn` and `ownWarn`. `paused` holds back everyone but the owner until it is set to `false`, and `pausedUntil` (ISO 8601 with offset) holds them back until that time; `paused: false` cannot be sent together with `pausedUntil`. With `worn: false`, every command gets `409 not_worn`. `warn` (0 to 86400 seconds, or `null` for none) puts a [short vibration](architecture.md#the-vibration-before-a-shock) before the shocks of everyone but the owner, at most once every that many seconds, and `0` is before every shock. From then on the device has its own, also with `null`, and `ownWarn: false` makes it follow the general one of `PATCH /me` again. The two cannot be sent together. A new `kind` says that the hub was flashed with the other firmware. It ends any output first, as unlinking does, with the same `409 stop_unconfirmed` and `?force=true`, and revokes the keys for a cable, which are for the firmware before. Everything else stays. While an account is linked it is refused with `409 account_linked`.
- `DELETE /devices/{deviceId}` deletes a device and its history.
- `GET /devices/{deviceId}/history` returns what reached the device in the last 30 days, newest first: `{ uses, next }` (`HistoryView`), 50 at a time. Send `next` as `?before=` to read on; it is `null` at the end. Owner only. Each use has `id`, `at`, `who` (`"owner"`, `"member"`, `"guest"` for a public link or `"key"` for an API key), `name` (what the owner called them at that moment, or `null`), `app` (the integration it came through, or `null`), `mode`, `intensity` (the highest it went) and `durationMs` (`null` while it is still held). Refused commands and stops are not in it.

## Members, grants and invitations

- `GET /spaces/{spaceId}/members` lists space members (`Member[]`). `POST /spaces/{spaceId}/members` adds a member (`{ userId, name? }`).
- `PATCH /spaces/{spaceId}/members/{userId}` (`{ name }`, string or `null`) and `DELETE /spaces/{spaceId}/members/{userId}` rename and remove a member (deleting their grants too). A webhook is removed by deleting it (`404 member_not_found` here).
- `GET /spaces/{spaceId}/people` lists the people and the webhooks of a space (`PersonView[]`): `userId`, `name`, `kind` (`"owner"`, `"member"` or `"webhook"`), `reachable`, `grant`, which is their [general permission](architecture.md#a-general-permission-and-others-by-device) or `null`, and `devices` with `{ deviceId, grant, own, told, takes }` for each device that they have a permission on. That `grant` is the one that counts there, and with `own: false` it follows the general one. Owner only.
- `PUT /spaces/{spaceId}/members/{userId}/grant` sets the general permission of a member, and with it every device that follows it. A device where the owner held them back stays paused. Webhooks have none.
- `PATCH /people/{userId}` with `{ "paused": true | false }` holds a person back on every device of whoever asks, in all of their spaces and all at once, or lets them on again. It changes none of their grants: `grant.paused` is `true` on each device meanwhile, also on one that they get later. Afterwards a device that was paused by itself still is, unless all of them were, and then none is. It answers `204`, or `404 member_not_found` for a webhook or for somebody who is in none of those spaces.
- `PUT /devices/{deviceId}/grants/{userId}` and `DELETE /devices/{deviceId}/grants/{userId}` create or replace, and delete one member's grant. `expiresAt` takes any offset, and every answer gives it in UTC, such as `2027-01-08T12:00:00.000Z`. A `PUT` gives that device a permission of its own, which does not follow the general one any more. While that person is held back everywhere they stay so, and a `paused` that was only read from there is not kept.
- `PATCH /devices/{deviceId}/grants/{userId}` returns the grant that counts from then on. `{ "own": false }` makes it follow the general permission, also on a device that they could not use yet, and answers `404 grant_not_found` when they have no general one. `{ "paused": true | false }` holds them back on that device alone and changes nothing else. While they are held back everywhere, `false` lets them on there and leaves each of the others paused by itself.
- `POST /spaces/{spaceId}/invitations` creates an invitation for one or more devices and returns an `InvitationView`. Its `code` has 12 characters, like `K7QF-2M0P-91BC`, and the link to send is `/g/<code>`. Its `id` names it in the routes of the space and opens nothing. Only the owner can issue invitations. Omitted modes default to `false`. `kind: "member"` is a link that one person accepts with their account and keeps. `kind: "guest"` is a public link: anyone who has it gets in without an account until `expiresAt` or until it is revoked. `kind: "key"` is an API key (`cc_sk_<code>`) that cannot be opened as a link.
- An invitation has `devices`, one `grant` for all of them, and may have `own`: another grant for some of them, by device id, which takes the place of `grant` there. Each device has its own `expiresAt`, and the invitation can be used while one of them has not ended.
- `GET /spaces/{spaceId}/invitations` lists the invitations of a space that can still be used, newest first, with the devices that still exist. `code` is `null` when the server cannot read it any more, because its `CREDENTIALS_KEY` changed. That invitation still works, and can be changed and revoked.
- `PUT /spaces/{spaceId}/invitations/{invitationId}` with `{ grant, own? }` changes what one allows. Without `own` no device has another one. `PATCH /spaces/{spaceId}/invitations/{invitationId}` with `{ paused }` holds it back on all of its devices, or lets it on again, and changes nothing else. `DELETE /spaces/{spaceId}/invitations/{invitationId}` revokes it. Once somebody took a member link it answers `409` with `invitation_used`: removing them is what takes them out.
- `GET /invitations/{code}` is public (no bearer token required). For `member` and `guest` invitations it returns the owner's name, the kind, the names of the devices, the grant, and in `own` the name and the grant of each device with another one, so the page can say who invites before sign-in. It returns `404` for `kind: "key"`.
- `POST /invitations/{code}/accept` takes a member link into the signed-in account and returns `{ deviceIds }`. The first person to accept keeps it, and anyone else gets `410` with `invitation_used`. It never changes a permission that the person already has, unless it has expired ([the rules](architecture.md#a-general-permission-and-others-by-device)).
- Removing a member, changing a grant or revoking a guest invitation stops any active output from that actor and closes their live WebSocket (`4403`).

## Integrations with OAuth

A program made for other people asks each of them for access with OAuth 2.1 instead of a key. The guide for developers, with a complete example, is [OAuth for integrations](oauth.md).

- `GET /.well-known/oauth-authorization-server` (RFC 8414), and `GET /.well-known/oauth-protected-resource` and `GET /.well-known/oauth-protected-resource/mcp` (RFC 9728) describe the server. A `401` of `/mcp` points at the last one.
- `POST /oauth/register` registers a program (RFC 7591). A program may instead use as its `client_id` the `https` address of a metadata document that it publishes.
- `GET /oauth/authorize` is the consent screen. PKCE with `S256` is required.
- `POST /oauth/token` exchanges a code, which lasts a minute and works once, or a refresh token. Access tokens (`co_...`) last an hour. A refresh token changes on every use and ends after 60 days without one. Using an old one, or a code twice, ends the authorisation.
- `POST /oauth/revoke` disconnects (RFC 7009).

The scopes are `view`, `vibrate`, `sound` and `shock`. A token reaches `GET /devices`, `/devices/{deviceId}`, `/devices/{deviceId}/state` and `/live`, `/spaces` and `/spaces/{spaceId}/devices`, and `POST /devices/{deviceId}/commands` and `/stop`. Everything else gets `403`.

Anyone who can view a device may authorise an integration on it. What it may do is what its own grant and the current grant of that person both allow, checked on every command. An integration never counts as the owner, so a pause also holds back the ones the owner authorised.

- `GET /devices/{deviceId}/integrations` lists them (`IntegrationView[]`): all of them for the owner, their own for anyone else. One that reaches several devices has the same `id` on each. `mcp` is true when the program asked for `<origin>/mcp` as its `resource` (RFC 8707) the last time it was authorised.
- `PUT /devices/{deviceId}/integrations/{integrationId}/grant` changes what one may do there. Owner only, and never a mode it did not ask for. `PATCH /devices/{deviceId}/integrations/{integrationId}/grant` with `{ paused }` holds it back or lets it on again, and changes nothing else.
- `DELETE /devices/{deviceId}/integrations/{integrationId}` ends it at once, live sockets included. For the person who authorised it that is everywhere. For the owner of the device it is on all the devices of that space.
- `GET /oauth/request` and `POST /oauth/request` are what the consent screen uses, with the session of the person.

## Provider connections and linking

The space owner manages connections under `/spaces/{spaceId}/connections`:

- `POST /spaces/{spaceId}/connections` stores `{ label, account }` (`ConnectionInput`), where `account` is `{ kind: "pishock", username, apiKey }` or `{ kind: "openshock", apiToken, server? }`. `server` is the address of an OpenShock server of their own, `https://<public name>`, of which only the origin is kept. Every request of that account goes there and to nowhere else. Without it the account is of `api.openshock.app`. The address is asked first whether it is OpenShock, without the token: `502 provider_error` with a `detail` when it does not say so, `400 invalid_server` for the name of this server, and `429 rate_limited` after 30 in a minute.
- `GET /spaces/{spaceId}/connections` lists `{ id, kind, label, server, hub, createdAt, deviceIds }` (`ConnectionView[]`), where `server` is `null` for the usual one, and `hub` is `true` for a [hub of this server](#hub-with-this-server-as-its-own), which has no account. Credentials are write-only and never returned.
- `DELETE /spaces/{spaceId}/connections/{connectionId}` deletes a connection and unlinks its devices back to the simulator.
- `GET /spaces/{spaceId}/connections/{connectionId}/shockers` lists the shockers visible to that stored connection (`ShockerOption[]`, with `remoteId`, `name`, `shared`, `number`, which is the one that a hub on USB knows it by or `null` when the provider does not say it, and any `problem` such as `old_firmware` or `paused`).
- `PUT /devices/{deviceId}/link` links a device with `{ connectionId, remoteId }` (`DeviceLink`: `shocker:<id>` or `share:<code>` for PiShock; shocker UUID for OpenShock; `radio:<model>:<number>` for a hub of this server). `DELETE /devices/{deviceId}/link` unlinks it. Both work also with a key for a cable. A device is one shocker, so linking it to another one revokes the cable keys with another number, and all of them when the account does not say the number, as for a shocker that somebody shares through OpenShock. While the provider does not answer, a device with cable keys is not linked (`502 provider_error`). Without any, an unlinked device goes back to the simulator.
- `GET /devices/{deviceId}/radio` returns `{ "radio": { "shocker": 12345, "model": "caixianlin" } }` (`RadioView`): how the shocker is called by radio, which a hub with OpenShock has to be told with each order over the cable. It comes from the linked OpenShock account or the hub of this server or, without either, from the cable keys, and is `{ "radio": null }` when neither says it. Owner only.
- `PUT /devices/{deviceId}/radio` with `{ shocker, model }` changes both on every cable key of the device and on its hub of this server, which is how a shocker is paired: while it is in pairing mode it learns the number of the next order that it hears. It may answer that one with a beep only, so send another a few seconds later to see that it obeys. What is on is stopped first (`409 stop_unconfirmed` unless `?force=true`), and whoever has the hub is told over its socket. It is refused with `409 no_cable` without a cable key or such a hub or with PiShock, with `409 account_linked` while an account is linked, and with `400 invalid_body` for the model `d80` on a hub of this server, which only takes that one over its cable. Owner only.
- Unlinking a device, deleting a connection, deleting a device or deleting a space attempts to stop active output first, unless only the account goes away and the output can go on over USB; if the provider does not confirm the stop, the endpoint returns `409` with `{ "error": "stop_unconfirmed" }` unless `?force=true` is passed.

## Hub with this server as its own

A hub with OpenShock can have ConCurrent as its server instead of OpenShock.app. In the app this is [ConCurrent Bridge](../guide/bridge.md). Its devices then have the way `wifi` without any account, and `hub: true` on it in `ways`. The space owner manages it:

- `PUT /spaces/{spaceId}/hubs/{hubId}` with `{ name }` makes it and answers with `HubCreated`: the connection, and its `secret` (`ch_...`), which is shown once and kept as a hash. The id is a UUID of your own, so the request can be repeated. For a hub that is there it makes another secret. The one before goes on working until the hub comes with the new one, and then it ends with its socket, so nothing is lost when the hub is never told. A secret that no hub came with ends after a day, also the first one, and the last 8 count. The one that a hub came with has no end. `404 not_found` when the id is of something else.
- `GET /spaces/{spaceId}/hubs/{hubId}` returns `{ online, firmware, pending }` (`HubView`). `firmware` is the version that it said when it last connected, and `null` until it connects for the first time. `pending` is `true` while there is a secret that it has not come with yet and that has not ended.
- `DELETE /spaces/{spaceId}/connections/{connectionId}` removes it, as an account.
- `PUT /devices/{deviceId}/link` with `{ connectionId: hubId, remoteId: "radio:caixianlin:12345" }` puts a shocker of the hub on a device. The hub does not know which shockers it has, so nothing checks the number. A device with cable keys keeps those with the same number.

The hub is told the name of this server and the secret over its USB cable ([how](drivers.md#openshock-with-this-server-as-its-own)). From then on it calls these, which are for its firmware and take nothing but that secret:

- `GET /1` says `{ message, data: { version, commit, currentTime } }`. Its command `domain` asks it. `message` is not `OpenShock`, because there are no accounts of OpenShock here.
- `GET /1/device/self`, with the secret in `DeviceToken`, says `{ data: { id, name, shockers: [] } }`.
- `GET /2/device/assignLCG`, with the same header, says `{ host, port, path, country }`: where its socket is.
- `GET /2/ws/hub` is that socket, with the secret in `Device-Token`. Its messages are FlatBuffers, in `apps/worker/src/hub-wire.ts`.

They answer `401` to a wrong secret, after which a hub waits for 5 minutes, and `429` while the database fails, because with other errors it asks again every second.

A command for a hub that is not there fails with `502 send_failed` and the `detail` `The hub is offline`, and one that the hub did not read in 1.5 seconds with `The hub did not answer`.

## Webhooks and MCP

- Inbound webhooks are managed by the device owner at:
  - `GET /devices/{deviceId}/webhooks` and `POST /devices/{deviceId}/webhooks`
  - `PATCH /devices/{deviceId}/webhooks/{webhookId}` and `DELETE /devices/{deviceId}/webhooks/{webhookId}`
  - `POST /devices/{deviceId}/webhooks/{webhookId}/secret` (rotates the signing secret)
  - Signed events are received at `POST /hooks/{webhookId}` (outside `/api/v1`).
- The Streamable HTTP MCP server listens at `POST /mcp` (outside `/api/v1`) with a Clerk session token, an API key or a guest token. Per-device keys (`ck_...`) are not accepted on `/mcp`.
- Both route through `DeviceSession` and reach the real linked device (or the simulator if the device is unlinked), subject to the same grant checks and audit log.

## Output, state, keys and stop

`GET /devices/{deviceId}/state` returns the current `StateFrame` for one device over HTTP (accepted for members, guests with `view` and per-device keys for that device).

Per-device keys (`ck_...`) are managed by signed-in members with access to the device (never guests):

- `POST /devices/{deviceId}/keys` accepts `{ name, shot?, widget?, id? }` (`shot`: `{ mode, intensity: 1..100, durationMs: 300..15000, otherModes?, warn? } | null`) and returns the plaintext secret once. `id` is a UUID of the caller's choice, to revoke the key also when the answer never came; one that is in use gets `409 key_exists`. Creating a key with a shot the creator may not send is refused. Only a SHA-256 hash of the 32-byte random secret is stored in D1.
- `widget: true` says that the key is for a widget of the Android app, which reads the device with it every quarter of an hour.
- With `notice: { push }` instead of a `shot`, the owner makes a key for the notification of a phone. `push` is the endpoint of a Web Push subscription made with the public key of `GET /push-key`. A new key for the same device and `push` takes the place of the one before, so a phone has one for each device. That key may also `GET /devices/{deviceId}` and `PATCH /devices/{deviceId}` to change its pause or set `worn: false`, never `worn: true`, `name` or `warn`. Whenever `PATCH` changes the device, a pause ends, the key is revoked or the device is deleted, the Worker sends an empty push to every phone but the one that asked. It also sends one when somebody uses the device, at most every 10 seconds. Only the push services of browsers are accepted.
- With `cable: { shocker }` instead, the owner makes the key of a phone or a computer that can have the hub on its [USB cable](#hub-on-a-usb-cable). `shocker` is the number of the shocker in that hub. When the hub has OpenShock it is the one it has by radio, and its `model` goes with it. A device may have several such keys, all with the same number: a new one revokes those with another, one that is not the number of the linked account gets `409 other_shocker`, and with an account that does not say its number every key gets `409 unknown_shocker`.
- `GET /devices/{deviceId}/keys` lists the caller's own keys for the device, or everybody's keys when the caller is the device owner.
- The keys of widgets and notifications end by themselves when nobody uses them for 30 days, or in the first day. That is what a phone leaves behind when the app is removed or its data deleted. The key of a cable ends after 180 days without use, which is a socket, a request or another secret: a hub may stay in a drawer for months, and a phone whose key ended has to be set up again. The other keys last until somebody revokes them.
- `POST /devices/{deviceId}/keys/{keyId}/secret` gives the key of a cable another secret, and answers like the creation of a key. The secret before ends at once, and a socket that was opened with it closes with `1000`. Only whoever made the key can ask, and any other key gets `404 key_not_found`. A computer does it each time that its page opens, because it keeps no secret.
- `DELETE /devices/{deviceId}/keys/{keyId}` revokes a key (allowed for its creator or the device owner).
- `DELETE /devices/{deviceId}/keys/self`, with the per-device key itself, revokes that key. It is how a widget that is removed takes its key with it.
- `POST /b/{key}` (outside `/api/v1`, no `Authorization` header) triggers the fixed `shot` of a per-device key, or sends a stop when the key has no `shot`. The key of a cable gets `403`. Any other HTTP method returns `405` (`Allow: POST`).

A per-device key is allowlisted to `GET /devices/{deviceId}/state`, `POST /devices/{deviceId}/stop`, `DELETE /devices/{deviceId}/keys/self` and (only when created with a `shot`) `POST /devices/{deviceId}/commands` inside that shot (its `mode` or one of its `otherModes`, with intensity and duration not above it). The keys of a notification and of a cable have the extra routes described here, and never `/commands`. Every command runs as the creator through `DeviceSession`, enforcing their current grant, cap, cooldown and schedule, and is recorded in `audit_log`. Keys stop working immediately on revocation or when their creator loses access.

## Notifications while worn

- `GET /push-key` returns the VAPID public key (`{ publicKey }`) a browser needs to subscribe to Web Push from this server.
- `PUT /push` registers a browser Web Push subscription (`{ endpoint, keys: { p256dh, auth }, language }`, where `language` is `"es"` or `"en"`). `DELETE /push` removes it (`{ endpoint }`).
- `PUT /devices/{deviceId}/told/{userId}` and `DELETE /devices/{deviceId}/told/{userId}` let the owner choose whether a member with a grant is told when the owner puts the device on.
- `PUT /devices/{deviceId}/told` with `{ "takes": true | false }` lets that member accept or refuse notifications for that device. `told` and `takes` on `DeviceView`, and `told`, `takes` and `reachable` on `PersonView`, report the current state (`takes` is `null` until they answer; after a `false`, choosing them again asks again).
- Moving from `worn: false` to `worn: true` notifies members who accepted, except those who are paused or whose grant expired, and nobody while the whole device is paused.

## Commands and pulses

`POST /devices/{deviceId}/commands` accepts `{ mode: "vibrate" | "sound" | "shock", intensity: 0..100, durationMs }` or `{ mode: "stop" }` and returns a `StateFrame`. The space owner is not clamped by a grant (only by device/provider limits). Members and guests are checked and clamped against their grant. Command durations are in milliseconds; grant `maxDuration` and `cooldown` are in seconds; weekly schedule days are UTC (`0` = Sunday, end time exclusive, windows may cross midnight).

A shock may carry `warn`, in seconds: a vibration goes a second before it, at most once every that many seconds, and `0` is always. `grant.warn` does the same without asking, and the one that is more often wins. The answer then comes after the shock has been sent, about a second later, and a stop in between answers `409 cancelled`.

A command may also carry `way` (`"usb"` or `"wifi"`), the [way](#hub-on-a-usb-cable) to try first. Without it, that is USB while it is online, or else Wi-Fi. When a way fails, is missing or is offline, the other one takes over, unless `failover` is `false`. What somebody refused ends there instead: a limit, a pause or a mode that PiShock or OpenShock does not allow, and a phone that says no while its hub is still there. The time counts from the first try, so nothing lasts longer than was asked for. When no way is left the answer is `502 send_failed`.

One-shot commands and live holds are both delivered as chains of short pulses:

- **PiShock:** 1000 ms pulses (`minMs: 16`, `renewMs: 1000`) to `POST /Shockers/OperateById/{id}` or `POST /Shockers/OperateByShare/{code}`. PiShock's HTTP API has no documented stop operation; output ends when pulses stop being renewed.
- **PiShock broker:** after the first command the same pulses go to `wss://broker.pishock.com/v2` when it is available. It is faster and has a stop command.
- **OpenShock (experimental):** 1200 ms pulses (`minMs: 300`, `renewMs: 1200`) to `POST /2/shockers/control`, staying within OpenShock's 120 requests/minute per-user limit. With several devices of one account in use the pulses are longer and further apart ([why](architecture.md#the-requests-of-an-account)).
- **USB cable:** 1000 ms pulses every 800 ms, of at least 16 ms for PiShock and 300 ms for OpenShock.

`POST /devices/{deviceId}/stop` is allowed for anyone with `view`, even during a cooldown or outside a schedule. It overtakes queued work and stops output for every actor on the device. It goes at once to every way that the output used, or to all of them when nothing was running, and what counts is the answer of the way of the last pulse while that is there. On success it returns `200` with a `StateFrame` (`stopUnconfirmed: false`). It is never refused for coming too often. Somebody who goes on stopping what is stopped already gets the confirmation of the last stop. On a linked device, if the provider refuses or times out after retries, it returns `502` with `{ "error": "stop_failed", "detail": "..." }` and sets `stopUnconfirmed: true` on the session's state frames until a later stop succeeds.

## WebSocket

Upgrade `GET /devices/{deviceId}/live`. Authenticate using either:

1. `Authorization: Bearer <token>` header, or
2. A `bearer.<token>` entry in `Sec-WebSocket-Protocol` (offer `["concurrent.v1", "bearer.<token>"]` from browsers; the server replies with `concurrent.v1` and never echoes the token subprotocol).

Query-string tokens are not accepted.

Client messages (`LiveMessage`):

- `{"type":"hold","level":20,"mode":"vibrate"}`: start or renew a hold, or change its level (`mode`: `vibrate`, `sound` or `shock`, default `vibrate`). Send at most 10 a second. Level `0` during a hold is a rest: the device goes quiet and the hold continues with the next level. `warn` is the same as in a command. `forMs`, in the message that begins the hold, ends it by itself after that long, counted from the shock when a vibration goes first. `way` and `failover` are the same as in a command, and those of the newest message count from the next pulse. After a failover the hold stays on the other way until it ends.
- `{"type":"release"}`: end the caller's hold.
- `{"type":"ready"}`: keep the connection to the provider open while a control is in view or the device is worn. Send it every 20 seconds. It has no answer and sends nothing to the device.
- `{"type":"auth","token":"<new-token>"}`: refresh the socket's bearer token before it expires.

Emergency stops are sent over HTTP with `POST /api/v1/devices/{deviceId}/stop`, not over the WebSocket.

Holds end on release, after 1500 ms without a heartbeat, on loss of access, or when the grant's `maxDuration` is reached. A hold interrupted by the server requires `release` before the next `hold` on that socket. The server closes the socket with `4401` when the token expires and `4403` when access is revoked.

Server state frames (`StateFrame`) include `type: "state"`, `simulated`, `mode`, `requestedLevel`, `acknowledgedLevel`, `lastAckAt` (epoch ms or `null`), `stopUnconfirmed`, `busy`, `warning` and `way`. `way` is the way of the last pulse of what is playing, and `null` while nothing is and in the simulator. `busy` is true while someone else is using the device. The owner may still take over; anyone else is refused with `busy`. `warning` is true from the vibration that goes before a shock until the shock, with both levels at 0.

## Hub on a USB cable

USB is one of the two ways to a hub, next to Wi-Fi, which is its PiShock or OpenShock account or, with OpenShock, this server itself. A device has it while it has a key made with `cable`, and may have several: one for each phone or computer that can have the hub. The socket that opened last is the one that counts. Making a key changes nothing for what is running. Revoking one ends an output only when it has no other way to go on. The kind of the device is the firmware of its hub.

That key may do what every per-device key may, and also `GET /devices/{deviceId}`, `PATCH /devices/{deviceId}` with `worn`, `paused` and `pausedUntil`, and upgrade `GET /devices/{deviceId}/cable`. Every other key and person gets `403` there. The token goes in `Authorization` or, from a page, in the `bearer.<token>` subprotocol, as in [`/live`](#websocket).

The phone or computer keeps the socket open for as long as the hub is ready, so an open socket is what `online: true` means. A second one with the same key replaces the first (`1000`).

- The server sends orders (`CableOrder`): `{"type":"pulse","n":7,"mode":"vibrate","intensity":20,"ms":1000,"at":1767225600000}` and `{"type":"stop","n":8}`. `n` counts the orders of that socket, `ms` is never above 1000, and `at` is the clock of the server. A pulse replaces the one before. A stop does not wait for the answer to anything.
- The first message on each socket is `{"type":"clock","at":1767225600000}`, which has no answer. A pulse that took over 1500 ms longer than the quickest message was held back by the network, and the phone drops it and says that it was late. The opening counts too: when it took that long, a computer sends `{"type":"clock"}`, is answered with another clock, and opens another socket only when that one is late as well. The Android app counts from the moment it asked for the socket. So the phone or the computer takes a pulse that is about 1.5 seconds old at most once a message arrived quickly, and 3 when none did. On a slow network and after a computer slept for a moment it can be about 5. The pulse may wait up to one second more for the hub, and it never plays for longer than a second.
- `{"type":"access"}` tells the phone to read the device again. It has no answer.
- The phone answers each order with `{"n":7,"ok":true}` (`CableAnswer`), `ok: false` when the hub did not take it. When the hub went away with the order, the socket closes right after that. If it is still open 150 ms later, somebody refused it, for example with the Stop of the phone, and the output ends. `{"n":7,"ok":false,"why":"late"}` is for a pulse that came too late, or before the phone could compare the clocks. It never went to the hub and nobody refused it, so the output goes on over Wi-Fi at once with the time that is left, unless the sender turned that off. An app from before `why` only says no, which counts as a refusal. Any other message closes the socket (`1008`).
- An order without an answer in 1500 ms fails and closes the socket (`1011`). The phone opens another one if it is still there. If the last stop was not confirmed, the first order on it is a stop.
- When the key is revoked or the device is deleted, the socket closes with `4403`, and a later upgrade gets `401`. Other keys and their sockets stay.

People on the live sockets get `{"type":"access"}` when the phone comes or goes, which means to read the device again.

## Verification

Automated tests run against local Miniflare (D1, Durable Objects, WebSockets), with a fake PiShock (`e2e/providers.mjs`) and a fake Clerk (`e2e/clerk.mjs`) for the whole app. None of them touches real hardware. What was tried on it is in [Architecture](architecture.md#device-sessions-and-pulses) and [Hubs on a cable](drivers.md).
