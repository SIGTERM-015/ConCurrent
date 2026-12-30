# Inbound webhooks

A webhook lets another service, such as a stream alert or a home automation, drive one device. The service sends a signed JSON event. The Worker matches it against the webhook's rules and turns it into a command. The command goes through the same grant check and `DeviceSession` Durable Object as a command from the app.

A linked device gets it as [short pulses](architecture.md#device-sessions-and-pulses), and one that is not linked uses the built-in simulator.

## A webhook is a member

Each webhook is a member of the space named `webhook:<id>`, with its own grant on its device. That grant starts with every mode off, so a new webhook can do nothing until the owner switches modes on. A webhook without `shock` in its grant can never shock, whatever its rules say. Its caps, cooldown, schedule and expiry apply like anyone else's. Deleting the webhook removes the member and its grant.

## Manage webhooks

Only the device owner can manage webhooks, under `/api/v1/devices/{deviceId}/webhooks`:

- `POST` creates one from `{ name, rules, grant? }`. The response holds the `secret`. It is shown once and cannot be read again.
- `GET` lists them, and `PATCH` and `DELETE` on `/{webhookId}` change and delete one.
- `POST /{webhookId}/secret` makes a new secret and invalidates the old one.

The Worker never stores the secret. It derives it from a per-webhook salt and `GUEST_TOKEN_SECRET`.

## Rules

`rules` is a list. The first rule whose conditions all hold decides the command. An event that matches no rule does nothing.

```json
[
  {
    "when": [
      { "path": "$.type", "op": "eq", "value": "tip" },
      { "path": "$.amount", "op": "gte", "value": 2 }
    ],
    "command": { "mode": "vibrate", "intensity": { "path": "$.amount", "scale": 5 }, "durationMs": 2000 }
  },
  { "when": [{ "path": "$.type", "op": "eq", "value": "panic" }], "command": { "mode": "stop" } }
]
```

- A path is `$` followed by `.key` or `[index]` steps, such as `$.items[0].kind`.
- Operators are `exists`, `eq` and `ne` for any value, and `gt`, `gte`, `lt` and `lte` for numbers.
- `intensity` is a number from 0 to 100, or a template that reads a number from the event and multiplies it by `scale`. The result is rounded and kept between 0 and 100. If the value is missing or not a number, the rule does not match.
- The grant then clamps intensity and duration to the webhook's caps.

## Send an event

`POST /hooks/{webhookId}` with the JSON body and the header:

```text
X-Concurrent-Signature: t=<unix seconds>,n=<nonce>,v1=<hex HMAC-SHA256 of "t.n.body" with the secret>
```

The nonce is 16 to 128 characters of letters, digits, `-` and `_`, new for each event. For example, in Node:

```js
import { createHmac, randomUUID } from 'node:crypto';
const body = JSON.stringify({ type: 'tip', amount: 3 });
const t = Math.floor(Date.now() / 1000);
const n = randomUUID();
const v1 = createHmac('sha256', secret).update(`${t}.${n}.${body}`).digest('hex');
await fetch(url, { method: 'POST', headers: { 'X-Concurrent-Signature': `t=${t},n=${n},v1=${v1}` }, body });
```

| Status | Body | Meaning |
| --- | --- | --- |
| 200 | `{ "matched": 0, ...state }` | Rule 0 matched and the command ran. |
| 200 | `{ "matched": null }` | No rule matched. |
| 400 | `{ "error": "invalid_json" }` | The request body is not valid JSON. |
| 401 | `{ "error": "bad_signature" }` | Wrong signature or unknown webhook. |
| 401 | `{ "error": "stale" }` | The timestamp is more than 300 seconds from the server clock. |
| 401 | `{ "error": "malformed" }` | The signature header is missing or malformed. |
| 403 | `{ "matched": 1, "error": "mode_denied" }` | A rule matched but the grant refused the command. |
| 409 | `{ "error": "replayed" }` | This nonce was already used in the window. |
| 413 | `{ "error": "payload_too_large" }` | The body is over 64 KiB. |
| 429 | `{ "error": "rate_limited" }` | Over one of the [limits](#limits). |
| 502 | `{ "error": "stop_failed", "detail": "..." }` | A matched stop rule was not confirmed by the provider. |
| 503 | `{ "error": "signing_unavailable" }` | The `GUEST_TOKEN_SECRET` of the server is [too short](../guide/deploy.md#4-generate-secrets-and-back-up-credentials_key), so no signature can be trusted. |

The signature is compared in constant time. The Worker keeps each nonce for the 300 second window, so a captured request cannot be sent again.

## Limits

Each one counts by the minute:

| What | Limit |
| --- | --- |
| Events of one webhook, but for its stops | 60 |
| Stops of one webhook | 600 |
| Requests from one address with a wrong signature or a nonce that was used | 120 |

- A stop is an event whose first matching rule is one of `stop`. Its limit is only there for a sender that has gone wrong.
- What is well signed never counts for its address. So whoever shares the address of an automation, or a sender with an old secret next to it, cannot hold back its stops.
- Past the limit of an address, the Worker still has to read the webhook and check the signature of each request, because nothing else tells a stop from the rest. It writes nothing for them.
- A header that is missing, malformed or stale is refused before the database is asked, and counts for nothing.
