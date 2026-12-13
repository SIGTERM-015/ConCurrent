# Worker API

## Working locally

`GET /openapi.json` lists the REST routes, request bodies, response schemas and authentication schemes. `GET /healthz` reports the release channel and version. The Worker serves the web build when `apps/web/dist/index.html` exists at Worker build time.

Apply `apps/worker/migrations/0001_spaces.sql` to the bound D1 database before serving API traffic. Configure `CLERK_ISSUER` and `CLERK_JWKS_URL` for one Clerk instance. Provide `GUEST_TOKEN_SECRET` as a secret binding with at least 32 random bytes. The local example lists binding names.

Send a Clerk session JWT or an invitation token in the HTTP bearer header. A space owner creates devices, manages members, sets per-device grants, and issues invitations. An identified invitee accepts with their named Clerk subject. Removing their membership deletes their grants. Revoking a guest invitation invalidates its token on the next request, WebSocket message, or state broadcast. Token expiry applies to open sockets too.

Commands and stops use `POST /api/v1/devices/{deviceId}/commands` and `POST /api/v1/devices/{deviceId}/stop`. The current session simulates sound and vibration. Shock requests receive HTTP 403. A view grant permits emergency stop through cooldowns and schedule restrictions. Command duration uses milliseconds. Grant duration and cooldown use seconds. Schedule days use UTC, with Sunday as 0 and the end time exclusive. A window may cross midnight.

Open `/api/v1/devices/{deviceId}/live` as a WebSocket. A browser offers two subprotocols, `concurrent.v1` and `bearer.<token>`. The server selects `concurrent.v1`. A hold frame is `{"type":"hold","level":20}`. Repeat it while held. Release with `{"type":"release"}`. State messages include `simulated`, `requestedLevel`, `acknowledgedLevel`, and `lastAckAt` in epoch milliseconds. The session expires a hold at its duration cap or after 1,500 ms without a heartbeat. A Durable Object alarm publishes the change. Alarm delivery can lag the deadline. An interrupted hold requires a release frame before that socket can start another hold.

Vitest runs the Worker in local Miniflare with SQLite-backed D1, Durable Objects, WebSockets and an in-process JWKS fixture. Each test run generates fresh signing keys. No device or identity provider connection is involved.

## Planned

Production provisioning, API keys, games, webhooks, and non-simulated device acknowledgements are outside this implementation.
