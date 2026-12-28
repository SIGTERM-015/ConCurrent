# Architecture

ConCurrent runs on one Cloudflare Worker. Hono serves the REST API, WebSocket upgrades, runtime configuration (`/config`), the MCP server (`/mcp`), signed inbound webhooks (`/hooks/*`), release metadata (`/healthz`), and the compiled web assets. A deployment runs a nightly or stable release. [Releases](releases.md) · [Deploy](deploy.md)

## Identity and access

The Worker verifies Clerk session JWTs against the JWKS derived from `CLERK_PUBLISHABLE_KEY`, and looks up guest tokens by their invitation code. D1 stores spaces, devices, memberships, per-device grants, invitations, encrypted provider connections, webhooks, and audit events. Owners manage a space. Members and guests see only devices they have permission to view.

| Field | Meaning |
| --- | --- |
| `view` | Read device state and request an emergency stop |
| `vibrate`, `sound`, `shock` | Granted output modes. Every mode starts off for an invited member or guest. The owner has all three on their own device |
| `maxIntensity`, `maxDuration` | Maximum intensity (0 to 100) and total duration (seconds, or `null` for no limit; `0` lets nothing through) |
| `cooldown` | Minimum seconds between the end of one output and the next command |
| `schedule` | Weekly UTC time windows for output |
| `games`, `webhooks` | `games` is checked by the web client before it offers the mini-games; `webhooks` is reserved in the grant schema |
| `expiresAt` | End of access |
| `paused` | Held back by the owner. Nothing can be sent, and the rest of the grant stays as it was |
| `warn` | A short vibration goes before a shock, at most once every this many seconds. `0` is before every shock, and without the field there is none |

An **integration** is a program that a person authorised with OAuth. The Worker is the authorization server (`src/oauth.ts`), and Clerk only says who the person is. Clerk can be an OAuth provider too, but its tokens carry scopes, not a grant for each device. `oauth_grants` keeps one grant per device and integration, and `access()` answers with the meeting of that grant and what the person may do at that moment. So whatever ends or limits the person does the same to the integration. The tables hold only hashes of codes, tokens and secrets, and go away with the person or the space. The consent screen is a page of the app that refuses to be framed, and it answers with the session token of the person in a header, so no other site can answer for them.

Invitation modes default to off. The Worker checks grants before every command and rechecks access while a hold is active. Removing a member, reducing a grant, or revoking an invitation stops any output that actor is running at once and, when no access is left, closes their live WebSocket (`4403`). The owner can also pause a device for everyone else (`PATCH /devices/:id` with `paused`), which reads as `grant.paused` for them and leaves every stored grant untouched. In Access, the switch next to a person, a public link or a key sets `paused` on that grant alone. With `pausedUntil` instead, the pause ends by itself: the Worker compares the time on every read, so no job has to run.

A device also says whether it is **worn** (`worn`, only the owner changes it). While it is not, `checkCommand` refuses every command with `not_worn`, the owner's too, whatever its origin. A stop always goes through. Taking it off ends a running output at once and also ends a pause that had an end. Devices start as worn. In Control, the light at the top is green when the device is worn and, as far as the provider says, reachable. PiShock does not say whether the hub is on. The owner's phone can show a notification meanwhile, woken by Web Push. The key pair that signs the pushes is made on first use and kept in D1 (`push_key`), its private half sealed with `CREDENTIALS_KEY`. The same Web Push tells the people the owner chose when they put the device on (`grants.told`), once they said yes (`grants.takes`), on the browsers they take notifications in (`pushes`). A no turns the owner's switch off, and turning it on again asks again. Those messages are encrypted for each browser (RFC 8291), so the push service cannot read them. A pause ends by the clock, and the alarm of `DeviceSession` only tells the phones.

While a PiShock is worn, the alarm of its `DeviceSession` also runs every 20 seconds, so that the first command finds nothing asleep. It keeps the session in memory and the connection to the broker open, and once a minute without other traffic sends the shocker a vibration at 0 ([driver](../packages/drivers/README.md)). An open page keeps its own connection busy meanwhile, out of view too. It begins when the owner puts the device on or with its first command, and ends when they take it off or 12 hours after the last use, because Cloudflare bills a Durable Object for the time it is awake. [Worker API](api.md) · [Android](android.md)

## Device sessions and pulses

Each device has a Durable Object (`DeviceSession`) that is the single path to that device across the web app, REST API, MCP server, and inbound webhooks. One actor drives a device at a time (the owner can take over; others receive `busy`, and see it in the state before they try). Explicit stop always wins: it overtakes queued work, ends output for every actor, and does not queue behind pending sends.

Unlinked devices use a built-in simulator. Linked devices send commands to the configured PiShock or OpenShock provider API as a chain of short pulses:

- **PiShock** (Public API v1, `api.pishock.com`): pulses of **1000 ms** (`minMs: 16`, `renewMs: 1000`). PiShock's HTTP API has **no documented stop** operation. `stop()` sends the shortest vibration (`16 ms`) at intensity `0`, and nothing in PiShock's documentation guarantees that it cuts an in-flight pulse. Output is bounded because pulses are about one second long and end when they stop being renewed.
- **PiShock broker** (`broker.pishock.com`): used as soon as it connects, which starts with the first command. A command replaces the running one, so pulses of 1000 ms are renewed every 800 ms and a new level can follow after 80 ms (`changeMs`). It has a stop command, `e`. When the broker fails or does not answer, the same command goes over HTTP.
- **OpenShock (experimental)** (`api.openshock.app`): pulses of **1200 ms** (`minMs: 300`, `renewMs: 1200`, `changeMs: 600`), using 50 of OpenShock's 120 requests/minute per-user budget, or about 100 while the level keeps changing (stops count against that budget). OpenShock has an explicit `Stop` command (`exclusive: true`).

**A hub on a USB cable.** The owner can plug a PiShock hub into their Android phone, and then that phone takes the place of the provider (`src/cable.ts`). The mode is on exactly while the device has a key with `cable` in `device_keys`, one at most. `wayOf()` reads that and the account in one query wherever a driver is chosen, so a device in cable mode never reaches PiShock, not even while the phone is out of reach. The phone holds a WebSocket open while the hub is ready, and only passes the pulses on. The grant check, the pace, the warning and the history stay in `DeviceSession`. Its socket has a tag of its own, by which the session finds it again after it slept and keeps it apart from those of people. Turning the mode on or off ends what is running and never moves it to the other way. [Worker API](api.md#hub-on-a-usb-cable)

When the level or mode changes, the session does not wait for the next renewal. It sends the new one once `changeMs` has passed since the last pulse, with the same permission check as any pulse. Levels that arrive faster than that are skipped, and the newest wins. The session also counts requests: each one, stops included, uses `changeMs` of the budget, and after 10 requests ahead of that pace new levels and new outputs wait. Stops and renewals never wait. The count is per device, so two OpenShock devices of one account share a limit that neither sees.

A `hold` with level 0 during an output is a **rest**. The device is stopped at once and the output stays alive on heartbeats. The next level above 0 continues it with no new cooldown and no new audit row, and the duration limit keeps counting from the start. Without a running output it does nothing.

A hold ends on release, after 1500 ms without a heartbeat, on loss of access, or when the total duration cap is reached. Every output, timed commands included, also ends when the device session restarts, for example during a deploy: it is stopped and never taken up again. Durable Object alarms can fire late, so renewal checks elapsed time and shortens or ends output accordingly. On an explicit stop, the session retries provider stop up to three times; if the provider still refuses or cannot be reached, the session reports `stop_failed` (`502`) and keeps `stopUnconfirmed: true` in state frames until a later stop succeeds. An accepted stop is a provider API acknowledgement. The application has no independent sensor for physical output. The PiShock driver is used with real hardware. OpenShock support is experimental and has only been tested against a stand-in of its API.

## The vibration before a shock

A shock can have a vibration before it, so that it does not come as a surprise: 500 ms at 50, and the shock 1000 ms after it began (`WARNING` in `packages/core`). `DeviceSession` sends both, so it is the same from the web app, a widget, the API, MCP or a webhook. It never goes before a vibration or a sound.

Three places can ask for it, and the one that wants it most often wins: the device for everyone but its owner (`devices.warn`), the grant of one person, link, key, webhook or integration (`warn`), and whoever sends it (`warn` in the command, in the `hold` or in the shot of a per-device key). Nobody can make rarer what the owner asked for. `access()` puts the first two together, so `grant.warn` is what holds for that person. The owner's own shocks have one only when they ask for it.

The time since the last one is counted for each person, and for each public link as a whole, from the shock that followed it. It survives a restart. Shocks of one output less than 3 seconds apart, such as those of a rhythm, are one shock. After a longer rest, the next one may need another vibration.

Between the vibration and the shock the state has `warning: true`. A release, a stop, a rest, a pause or lost access in that second means no shock. If the vibration does not reach the device, the shock is not sent either. When the vibration is refused and the shock is weaker than it, it is tried once more at the level of the shock, because the provider may have a lower limit of its own. A vibration that somebody asks for stays under their `maxIntensity`, and one that the owner asks for does not, so that it is always felt. The time asked for, `maxDuration` included, begins with the shock.

## History

`audit_log` has a row for every command, refused ones and stops included, and keeps it for 30 days. The owner reads the ones that reached the device as its history. A row is written when the first pulse arrives, with who sent it as the owner knew them then (`who`, `name`, `app`), so a name does not change later or go away when the owner removes the person. Someone who deletes their account takes their rows with them. When the output ends, the row gets the highest level and the real duration. A new mode during a hold is a new row, so a shock never hides behind the vibration it began as. The vibration before a shock has no row, unless the shock never came. A restart between the first pulse and the next save leaves a row without a duration.

Each use also wakes the phones that show the owner's notification: at once for the first, and then at most every 10 seconds, because each phone reads the device and that also asks the provider. A hold that went higher than it began wakes them again when it ends.

## Connections

Owners store write-only PiShock or OpenShock credentials under a space. Connection configs and device links are encrypted in D1 with AES-256-GCM using `CREDENTIALS_KEY` and per-row authenticated data. D1 foreign keys enforce space and provider boundaries on both sides of a link. Deleting a connection or unlinking a device stops active output first (refusing with `409 stop_unconfirmed` unless `?force=true` is passed) and falls back to the simulator.

## Web client and planned work

The Preact PWA (`apps/web`) builds with Vite and is bundled into the Worker's static assets. It loads `CLERK_PUBLISHABLE_KEY` from `GET /config` at runtime, connects to `/api/v1/*` and `/api/v1/devices/:id/live`, includes connection/shocker linking, member/guest grants, and both mini-games (Roulette and Guess), and keeps an offline `?demo` mode. It is in Spanish and English: `src/ui/language.ts` settles the language when the page opens, and every text is written in both, side by side, with `t(es, en)`.

Several devices can follow one print. The page keeps one live link per device: the first device leads, and the others get the same mode and level, each clamped to its own cap. A device that is refused or cut stays out until the next touch while the rest go on. The Worker sees independent holds, so every grant is checked as usual.

`/?widget=<id>&state=<nonce>` is the page the Android widget opens to choose what its button sends. It creates a per-device key and hands it back to the app (see [Android](android.md)).

A heart-rate band can drive the print (`control/heart.ts`). The page reads the standard Bluetooth Heart Rate service through Web Bluetooth, which exists in Chrome and Edge on Android and desktop but not in Safari or Firefox, so the option only appears where it works. A rule turns each reading into a level: a beat per heartbeat, a level that grows with the pulse, or a fixed level above or below a limit. The result goes through the same hold as a finger. Readings stay in the page and are never sent to the Worker. With no reading for five seconds the output rests, and it goes on when readings return.

`/?boton` is the same page without the app. It ends in the address `/b/<key>`, where a `POST` sends the fixed shot of the key, or a stop when it has none. It is meant for Apple's Shortcuts, since there is no native iOS app. Other methods get `405`, so a link preview cannot press it.

Without a network the installed app still opens, says so, and loads by itself when the server answers again. Nothing is queued to be sent later. `browser/a11y.test.mjs` runs the WCAG 2.2 AA rules of axe on every main screen, on a phone and on a desktop.
