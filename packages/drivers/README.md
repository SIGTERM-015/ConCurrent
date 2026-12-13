# @concurrent/drivers

HTTP device drivers for PiShock and OpenShock, written for Cloudflare Workers using standard `fetch` only (no Node APIs).

## Interface

Every driver implements `DeviceDriver` (currently declared in `src/types.ts` and intended to be re-exported from `@concurrent/core` once that package lands):

- `kind`: `'pishock' | 'openshock'`
- `send(cmd: DriverCommand): Promise<DriverResult>`
- `stop(): Promise<DriverResult>`
- `status(): Promise<DriverStatus>`

Use `createDriver(config, deps)` with a `zod`-validated config discriminated by `kind`. Credentials are passed via constructor/config arguments, never read from environment variables, never logged, and redacted or omitted from returned errors.

## Verified API Documentation

### PiShock

Verified against the official PiShock documentation:

- API Index: `https://docs.pishock.com/pishock/api-documentation/%E2%9A%A1-api-documentation-index.html`
- Legacy HTTP API Documentation: `https://docs.pishock.com/pishock/api-documentation/pishock-legacy-api-documentation.html`
- Current API Documentation (account/device discovery): `https://docs.pishock.com/pishock/api-documentation/pishock-api-documentation.html`
- Official community reference linked from the PiShock index (`Python-PiShock`): `https://github.com/zerario/Python-PiShock/blob/main/src/pishock/zap/httpapi.py`

Verified details used by `PiShockDriver`:

- Control endpoint: `POST https://do.pishock.com/api/apioperate/` with `Content-Type: application/json`.
- Body fields: `Username`, `Apikey`, `Code` (share code), `Name` (log label), `Op` (`0` = Shock, `1` = Vibrate, `2` = Beep/sound), `Duration` (integer seconds, `1..15`), and `Intensity` (integer `0..100`, omitted for beep).
- Success responses return HTTP 200 with `text/plain` body `Operation Succeeded.` (or `Operation Attempted.` per Python-PiShock). Application errors also return HTTP 200 with plain-text messages (`Not Authorized.`, `This code doesn't exist.`, `Shocker is Paused...`, `Device currently not connected.`, etc.).
- Status endpoint: `POST https://do.pishock.com/api/GetShockerInfo` with JSON `{ Username, Apikey, Code }`, returning JSON including `online`.
- Duration mapping: milliseconds are floored to whole seconds and clamped to `15` seconds so a pulse never exceeds what was requested. Requests below `1000` ms are rejected rather than rounded up to 1 second.

### OpenShock

Verified against the official OpenShock OpenAPI specification, Wiki, and API source code:

- Live OpenAPI 3.2 spec: `https://api.openshock.app/openapi.json` (served by Scalar at `https://api.openshock.app/scalar/viewer`)
- Wiki Developer & API Docs: `https://github.com/OpenShock/Wiki/blob/master/docs/dev/index.mdx`
- Control endpoint source: `https://github.com/OpenShock/API/blob/master/API/Controller/Shockers/SendControl.cs`
- Control payload & enum source:
  - `https://github.com/OpenShock/API/blob/master/Common/Models/ControlRequest.cs`
  - `https://github.com/OpenShock/API/blob/master/Common/Models/WebSocket/User/Control.cs`
  - `https://github.com/OpenShock/API/blob/master/Common/OpenShockDb/Enums/ControlType.cs`
  - `https://github.com/OpenShock/API/blob/master/Common/JsonSerialization/JsonOptions.cs`
- Hard limits source: `https://github.com/OpenShock/Internal.Net/blob/master/Internal.Common/Constants/HardLimits.cs`
- Auth headers source:
  - `https://github.com/OpenShock/API/blob/master/Common/Constants/AuthConstants.cs`
  - `https://github.com/OpenShock/API/blob/master/Common/Extensions/HttpContextExtensions.cs`
- Shocker & hub status endpoints source:
  - `https://github.com/OpenShock/API/blob/master/API/Controller/Shockers/GetShockerById.cs`
  - `https://github.com/OpenShock/API/blob/master/API/Controller/Devices/DevicesController.cs`
  - `https://github.com/OpenShock/API/blob/master/Common/Errors/HubError.cs`

Verified details used by `OpenShockDriver`:

- Control endpoint: `POST https://api.openshock.app/2/shockers/control` (v2 preferred over deprecated v1).
- Headers: `Open-Shock-Token: <apiToken>` (wiki-documented; backend accepts `OpenShockToken` and `Open-Shock-Token`), `User-Agent: <app identifier>` (required, empty User-Agent returns 403), `Content-Type: application/json`.
- Body: `{ shocks: [{ id, type, intensity, duration, exclusive }], customName? }`.
  - `id`: shocker UUID.
  - `type`: string enum `"Stop" | "Shock" | "Vibrate" | "Sound"` (serialized via `FlagGuardedJsonStringEnumConverter`).
  - `intensity`: integer `0..100`.
  - `duration`: integer milliseconds `300..65535`. Floored and clamped to `65535`; requests below `300` ms are rejected so a pulse is never silently extended.
  - `exclusive`: boolean; set to `true` on `stop()` so emergency stop overrides active live control sessions.
- Status check: `GET /1/shockers/{shockerId}` resolves the parent hub `data.device` UUID, then `GET /2/devices/{deviceId}/lcg` returns HTTP 200 when the hub is online on a gateway or HTTP 404 (`Device.NotOnline`) when offline.

## Unverified / Notes

- **PiShock HTTP `stop()`**: PiShock's legacy HTTP API has no dedicated stop command (real-time stop `'e'` exists only on the PiShock WebSocket/Redis broker API). Over HTTP, `stop()` sends `Op: 1` (vibrate), `Intensity: 0`, `Duration: 1`. Whether every PiShock firmware version immediately cancels an in-flight pulse on an HTTP `Intensity: 0` vibrate could not be verified against live hardware.
- **PiShock sub-second HTTP durations**: `Python-PiShock` notes an undocumented experimental behavior where integer durations `100..1500` may be treated as milliseconds on newer hubs, with a warning that older Plus models interpret `0.3` as 3 seconds. Because this is undocumented and unsafe on older hardware, `PiShockDriver` uses only documented integer seconds (`1..15`) and rejects durations under `1000` ms.
- **PiShock `GetShockerInfo` exact JSON casing**: Official docs state `GetShockerInfo` returns JSON with client ID, name, maximum intensity, maximum duration, and online status, without publishing a literal JSON schema snippet. The `online` boolean field name was corroborated from community clients (`pishock-ts` / `Python-PiShock`), not from a live PiShock API call.
- **OpenShock shared shockers in `status()`**: `GET /1/shockers/{shockerId}` filters by `x.Device.OwnerId == CurrentUser.Id`, so `status()` returns `{ online: false }` when the token belongs to a user who only has a share rather than owning the shocker. Checking shared shockers would require scanning `GET /1/shockers/shared`, which is not yet wired.
- **Battery level**: Neither PiShock's HTTP `GetShockerInfo` nor OpenShock's HTTP OpenAPI specification exposes shocker battery percentage; `status()` therefore omits `battery`.
- **Live service verification**: No real HTTP requests were sent to PiShock or OpenShock endpoints during development or testing.
