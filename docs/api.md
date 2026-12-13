# Worker API

`GET /openapi.json` describes each public operation, request body, response and authentication scheme. `GET /healthz` reports the release channel and version. The Worker serves the web build when the assets exist at build time.

## Setup

Apply the D1 migrations in filename order, including `0001_spaces.sql` and `0002_connections.sql`. Configure `CLERK_ISSUER` and `CLERK_JWKS_URL` for one Clerk instance. Provide `GUEST_TOKEN_SECRET` with at least 32 random bytes. Set `CREDENTIALS_KEY` to the standard base64 encoding of exactly 32 random bytes. Keep this key stable across deployments that share a database. Rows encrypted with a different key are unreadable.

## Discover and share devices

REST paths below use the prefix `/api/v1`. Authenticate with an HTTP bearer header containing a Clerk session JWT or an expiring guest token.

- `GET /me` returns the authenticated actor and their spaces. The actor's `expires` is an epoch timestamp in milliseconds.
- `GET /devices` lists the devices the actor can view across those spaces. Each entry contains `id`, `name`, `kind`, `spaceId`, `grant`, `owner` and `online`. Simulators are online. Linked devices report their provider's status at request time.
- `GET /devices/{deviceId}/members` lists the device's space members. Only the space owner can use it.
- `POST /devices/{deviceId}/invitations` creates a single-device invitation. It accepts the space invitation body with an optional `devices` field. If present, the list must contain exactly the device in the path. Only the owner can issue an invitation. Each omitted mode defaults to false. Guest grants require `expiresAt`.
- Identified invitees accept with their named Clerk subject. Removing their membership deletes their grants. Revocation and expiry apply to subsequent HTTP requests, WebSocket messages and state broadcasts.

## Provider connections

The owner can create, list and delete connections under `/spaces/{spaceId}/connections`. Creation takes `{ kind, label, config }` with the matching provider's driver configuration. The Worker accepts the default PiShock and OpenShock service endpoints. Responses contain only `id`, `kind`, `label`, `createdAt` and `deviceIds`.

To link a device, pass both `connectionId` and `remoteId` when creating or patching it. Use a PiShock share code or an OpenShock shocker UUID. The connection must belong to the same space and provider. D1 stores the configuration and linked remote ID under AES-256-GCM with fresh IVs and row-specific authenticated data. Deleting a connection removes its links. The affected devices then use the simulator.

## Webhooks and MCP

Signed inbound webhooks live under `/hooks/*` and are managed by the owner. The MCP server answers at `/mcp`. Both act through the same permission check as the REST API. See the Webhooks and MCP pages of the documentation site.

## Output and stop

`POST /devices/{deviceId}/commands` accepts vibrate, sound and shock. Unlinked devices use a simulator and linked devices send to the provider. The space owner is not clamped by the Worker, so owner shock at intensity 100 for any duration is allowed, subject only to the device and provider limits. Members and guests use their grant, where each mode is off until the owner enables it, and intensity and duration are clamped to the grant. Command durations use milliseconds. Grant durations and cooldowns use seconds. Weekly schedule days use UTC, with Sunday as 0 and the end time exclusive. A window may cross midnight.

`POST /devices/{deviceId}/stop` permits a viewer to stop during cooldown or outside a schedule. On a linked device it calls the provider driver. A successful provider request returns `{"type":"stop_requested","simulated":false}`. PiShock has no dedicated stop operation. The response confirms the provider accepted the request. A stop on a linked device is always attempted, including after a failed send.

## WebSocket

Upgrade `GET /devices/{deviceId}/live`. The Worker uses the first supplied credential in this order.

1. The `Authorization: Bearer <token>` header.
2. A `bearer.<token>` entry in `Sec-WebSocket-Protocol`.
3. The `access_token` query parameter.

An invalid higher-priority credential returns 401. The subprotocol and query forms apply only to this upgrade route. Browsers can offer both `concurrent.v1` and `bearer.<token>` to select `concurrent.v1` in the response. A client offering only the bearer subprotocol gets that subprotocol back in the upgrade headers. Prefer the two-protocol form to keep tokens out of URLs and response headers.

Send `{"type":"hold","level":20,"mode":"vibrate"}` while held (`mode` is `vibrate`, `sound` or `shock` and defaults to `vibrate`) and `{"type":"release"}` on lift. The Worker renews the output in slices of up to 1,000 ms for PiShock and 400 ms for OpenShock, on the linked device or the simulator. Release, 1,500 ms of heartbeat loss, loss of access, and the total duration cap end renewal. An interrupted hold requires release before the next hold on that socket. Durable Object alarms can arrive late. State frames include `simulated`, `requestedLevel`, `acknowledgedLevel` and `lastAckAt` in epoch milliseconds.

## Verification

The integration tests use local Miniflare with D1, Durable Objects, WebSockets and fixture providers. Fake-clock tests exercise renewal, release, heartbeat loss, total duration and stop after a failed send. Live hardware behavior and production provisioning have not been verified.
