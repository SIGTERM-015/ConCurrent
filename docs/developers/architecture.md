# Architecture

ConCurrent runs on one Cloudflare Worker. Hono serves the REST API, WebSocket upgrades, runtime configuration (`/config`), the MCP server (`/mcp`), signed inbound webhooks (`/hooks/*`), release metadata (`/healthz`), and the compiled web assets. A deployment runs a nightly or stable release. [Releases](releases.md) · [Deploy](../guide/deploy.md)

## Identity and access

The Worker verifies Clerk session JWTs against the JWKS derived from `CLERK_PUBLISHABLE_KEY`, and finds the link of a guest token by its code ([how](#the-code-of-a-link-or-a-key)). A session is only taken at the address of the page that got it, which Clerk writes in its `azp`, because other apps can share the instance of Clerk. So a server can have several addresses without a list of them. Clerk leaves `azp` out when the browser sends no `Origin`, as in [a top-level navigation](https://github.com/clerk/javascript/issues/8231), and its [guide](https://clerk.com/docs/guides/sessions/manual-jwt-verification) says to skip the check then, so such a token is taken. The page asks with `fetch`, which does send it. D1 stores spaces, devices, memberships, per-device grants, invitations, encrypted provider connections, webhooks, and audit events. Owners manage a space. Members and guests see only devices they have permission to view.

| Field | Meaning |
| --- | --- |
| `view` | Read device state and request an emergency stop |
| `vibrate`, `sound`, `shock` | Granted output modes. Every mode starts off for an invited member or guest. The owner has all three on their own device |
| `maxIntensity`, `maxDuration` | Maximum intensity (0 to 100) and total duration (seconds, or `null` for no limit; `0` lets nothing through) |
| `cooldown` | Minimum seconds between the end of one output and the next command |
| `schedule` | Weekly UTC time windows for output |
| `games`, `webhooks` | `games` is checked by the web client before it offers the mini-games; `webhooks` is reserved in the grant schema |
| `expiresAt` | End of access. Any offset is accepted, and it is kept and returned in UTC (`2027-01-08T12:00:00.000Z`) |
| `paused` | Held back by the owner. Nothing can be sent, and the rest of the grant stays as it was |
| `warn` | A short vibration goes before a shock, at most once every this many seconds. `0` is before every shock, and without the field there is none |

An **integration** is a program that a person authorised with OAuth. The Worker is the authorization server (`src/oauth.ts`), and Clerk only says who the person is. Clerk can be an OAuth provider too, but its tokens carry scopes, not a grant for each device. `oauth_authorizations.mcp` keeps whether it asked for the MCP server as its resource, which is how the app tells an assistant apart. A token serves the REST API and MCP either way. `oauth_grants` keeps one grant per device and integration, and `access()` answers with the meeting of that grant and what the person may do at that moment. So whatever ends or limits the person does the same to the integration. The tables hold only hashes of codes, tokens and secrets, and go away with the person or the space. The consent screen is a page of the app that refuses to be framed, and it answers with the session token of the person in a header, so no other site can answer for them.

Invitation modes default to off. The Worker checks grants before every command and rechecks access while a hold is active. Removing a member, reducing a grant, or revoking an invitation stops any output that actor is running at once and, when no access is left, closes their live WebSocket (`4403`). The owner can also pause a device for everyone else (`PATCH /devices/:id` with `paused`), which reads as `grant.paused` for them and leaves every stored grant untouched. The owner can also pause a person, on one device or on all of them, and a public link or a key as a whole. With `pausedUntil` instead, the pause ends by itself: the Worker compares the time on every read, so no job has to run.

A device also says whether it is **worn** (`worn`, only the owner changes it). While it is not, `checkCommand` refuses every command with `not_worn`, the owner's too, whatever its origin. A stop always goes through. Taking it off ends a running output at once and also ends a pause that had an end. Devices start as worn. In Control, the light at the top is green when the device is worn and, as far as the provider says, reachable. PiShock does not say whether the hub is on. The owner's phone can show a notification meanwhile, woken by Web Push. The key pair that signs the pushes is made on first use and kept in D1 (`push_key`), its private half sealed with `CREDENTIALS_KEY`. The same Web Push tells the people the owner chose when they put the device on (`grants.told`), once they said yes (`grants.takes`), on the browsers they take notifications in (`pushes`). A no turns the owner's switch off, and turning it on again asks again. Those messages are encrypted for each browser (RFC 8291), so the push service cannot read them. A push service that answers with a redirect is not followed, and that push counts as failed. A pause ends by the clock, and the alarm of `DeviceSession` only tells the phones.

While a PiShock is worn, the alarm of its `DeviceSession` also runs every 20 seconds, so that the first command finds nothing asleep. It keeps the session in memory and the connection to the broker open, and once a minute without other traffic sends the shocker a vibration at 0 ([driver](drivers.md)). An open page keeps its own connection busy meanwhile, out of view too. It begins when the owner puts the device on or with its first command, and ends when they take it off or 12 hours after the last use, because Cloudflare bills a Durable Object for the time it is awake. [Worker API](api.md) · [Android](android.md)

## The code of a link or a key

The 12 characters of an invitation (`/g/<code>`, `cg_<code>`, `cc_sk_<code>`) are all that it takes to use it, so nothing that is stored has them in clear, but for [the ones from before](#links-and-keys-from-before). `src/codes.ts` has all of this.

- The `id` of the row is an HMAC-SHA-256 of the code with `GUEST_TOKEN_SECRET`. The text that is signed begins with `concurrent:invitation:`, and the one of a webhook with `concurrent:webhook:`, so what is made for one is of no use in the other. A plain hash is not enough: a code has 60 bits, and whoever has the database could try them all on a computer of their own.
- `sealed` has the code with `CREDENTIALS_KEY`, bound to that `id`, because the owner can copy the link or the key again in **Access**. Only the views of the invitations of a space say it, and only to its owner.
- The `id` opens nothing. It names the invitation in the API, in `audit_log` (`guest:<id>:<visitor>`) and in the sessions of the devices. It is the HMAC itself and not a random one next to it, so there is one value to look for and one to convert.

**What a copy of what is stored gives.** With D1 and the storage of the Durable Objects, and without the secrets of the Worker: who shares what with whom, the names, the limits and the history, but no link, key, token or account that can be used. With `GUEST_TOKEN_SECRET` too, the codes can be tried one by one. With `CREDENTIALS_KEY` too, they can be read, and so can the accounts of the providers. `test/codes.test.mjs` uses links and keys in every way and looks for their codes in every table, in what each session keeps and in the log.

The address of a link has its code, because that is what a link is, and a page opens its socket with the code in `Sec-WebSocket-Protocol`. So a log of requests has it. The Worker writes neither in its own. Cloudflare would, when [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) keeps the invocations of a Worker: it says that it hides headers such as `Authorization`, and does not name that one, and what it hides of an address is a guess. So `cloudflare.config.ts` has the logs off, and the invocations off apart, for whoever turns the logs on there. Each deploy puts both as that file says. A log in front of the Worker, such as Logpush of the zone, is not ours to turn off, and whoever can read it may find codes there.

Another `GUEST_TOKEN_SECRET` ends every link and key that has the new `id`. Another `CREDENTIALS_KEY` leaves them working, with `code: null`: nobody can copy them any more.

### Links and keys from before

Their `id` is still the code, in clear, with nothing in `sealed`. Whoever looks for an invitation asks for both, the HMAC and the code (`NAMED`), so they work as they always did, also on a server without a good `GUEST_TOKEN_SECRET`. What is written of them elsewhere from now on has the HMAC. They only change to the new `id` in a later release, because the release before looks for the code alone:

| Release on the server | Links and keys from before | The ones made since |
| --- | --- | --- |
| This one | Work | Work |
| The one before, after going back | Work | Answer `401` or `404` until this one is back. Meanwhile **Access** shows their `id` as if it was the code. They can be revoked |

Going back loses nothing: a limit that changes or a link that is revoked meanwhile stays so, because both read the same rows.

## A general permission and others by device

A person has a general permission in a space (`members.policy`) and a row in `grants` for each device that they may use. That row follows the general one, or is its own (`own`), because each device may be on another part of the body. A device that follows keeps a copy of the general permission, written in the same transaction (`src/permissions.ts`). So `access()` reads one row for a command, and there is one check. Grants from before have no general one and are their own. The one of a webhook always is.

- A new general permission changes every device that follows, and ends what is not allowed there any more. A device with its own does not change, whether it allows more or less.
- The owner can hold somebody back on one device. That outlives a change of the general one, and following it again. Ending it does not end a pause of the general one.
- The owner can hold somebody back everywhere (`members.paused`, the same in every space of that owner). No grant is written for it: `counting()` adds the pause to each one that is read, so the one check sees it, a new device or limit does not let them in, and each device is as it was once it ends. Two cases do write grants. When every device was paused by itself, ending it lets them on all of them, because a switch that does nothing would look broken. And letting them on one device meanwhile ends it, and leaves each of the others paused by itself.
- Whoever has every device paused by itself counts as held back everywhere when they get another one, or when one that had ended is renewed, so that one does not let them in either. One that has ended does not count.
- A public link or a key has no row in `grants`. Its invitation says what each device allows, and `grantOn()` picks it.

**A link for one person is only accepted with a tap.** The page says who invites and for what, also to somebody who is signed in, because opening a link is not a yes. Whoever accepted it before goes straight in. A public link opens at once and changes no account.

**Accepting a link never changes a limit that the person already has.** The first link that somebody accepts sets their general permission. On a later one:

- A device that they can use stays as it is, whatever the link says, unless its permission has ended. Then it gets what the link says.
- The general one changes only when there is none or it has ended. Devices that followed the ended one and are not in the link stay ended.
- A device that is new to them follows the general one when the link says the same as that one, and else gets its own.
- Only the owner ends a pause. A device that is new to somebody whose general permission is paused begins paused.

So in whatever order somebody opens their links, each device allows what the owner wrote for it in one of them, and never a mix. An acceptance and a change of the same link at the same time count one after the other.

With several devices together, the web app makes the level of each one relative to its own maximum. The Worker does not know about that. It gets one level for each device and clamps it to the grant there, as for a device alone.

## Device sessions and pulses

Each device has a Durable Object (`DeviceSession`) that is the single path to that device across the web app, REST API, MCP server, and inbound webhooks. One actor drives a device at a time (the owner can take over; others receive `busy`, and see it in the state before they try). Explicit stop always wins: it overtakes queued work, ends output for every actor, and does not queue behind pending sends.

Devices without any way to a hub use a built-in simulator. The others send commands as a chain of short pulses, over a USB cable or to the PiShock or OpenShock provider API:

- **PiShock** (Public API v1, `api.pishock.com`): pulses of **1000 ms** (`minMs: 16`, `renewMs: 1000`). PiShock's HTTP API has **no documented stop** operation. `stop()` sends the shortest vibration (`16 ms`) at intensity `0`, and nothing in PiShock's documentation guarantees that it cuts an in-flight pulse. Output is bounded because pulses are about one second long and end when they stop being renewed.
- **PiShock broker** (`broker.pishock.com`): used as soon as it connects, which starts with the first command. A command replaces the running one, so pulses of 1000 ms are renewed every 800 ms and a new level can follow after 80 ms (`changeMs`). It has a stop command, `e`. When the broker fails or does not answer, the same command goes over HTTP.
- **Hub of this server**: a hub with OpenShock that has ConCurrent as its own server. Pulses of 1000 ms, renewed every 600 ms (`HUB_TIMING`), because firmware 1.6.0 lets its Wi-Fi sleep between messages, which by OpenShock's own note holds one back for 100 to 300 ms. A new level follows after 80 ms, and it has a stop.
- **OpenShock (experimental)** (`api.openshock.app`): pulses of **1200 ms** (`minMs: 300`, `renewMs: 1200`, `changeMs: 600`), using 50 of OpenShock's 120 requests/minute per-user budget, or about 100 while the level keeps changing (stops count against that budget). Several devices of one account [share it](#the-requests-of-an-account). OpenShock has an explicit `Stop` command (`exclusive: true`).

**Two ways to a hub.** USB is a phone or a computer of the owner that has the hub on its cable (`src/cable.ts`), and Wi-Fi is the PiShock or OpenShock account, or a hub of this server. `waysOf()` reads both in one query. USB exists while the device has a key with `cable` in `device_keys`, one for each phone or computer, and is online while one of them holds its WebSocket open. The one that opened last counts. It only passes the pulses on: the grant check, the pace, the warning and the history stay in `DeviceSession`. Its socket has a tag of its own, by which the session finds it again after it slept and keeps it apart from those of people. Over USB, pulses of 1000 ms are renewed every 800 ms with both firmwares, and OpenShock takes none under 300 ms ([what each one says](drivers.md)). The nudge that keeps a shocker awake is for PiShock only. [Worker API](api.md#hub-on-a-usb-cable)

`pick()` in `src/ways.ts` is the one place that decides where the next pulse goes. It tries the way that was asked for, or else USB while it is online, or else Wi-Fi. A way that fails, is missing or is offline gives over to the other one, unless the sender turned that off, and the output does not go back until it ends. What somebody refused does not go over the other way: a limit or a pause set in PiShock or OpenShock, or the Stop of the phone that has the hub. A pulse that this phone or computer drops because it came too late was refused by nobody, so it does go over the other way. OpenShock accepts a command for a hub that is offline, so the session asks it whether the hub is there before it counts on that way. Only the session asks, and it counts those requests. The list of devices says what it already knows, or `null`, and when the answer changes people are told to read the list again. An output never moves to an account that was linked after it began.

An attempt without an answer may have been felt. So the time of an output counts from its first attempt, and only what is left goes over the other way. A warning that may have arrived is not repeated, and then there is no shock. One that was dropped for being late was not felt, so it goes over the other way before its shock. A stop goes to every way that the output used, at the same time. It is confirmed by the way of the last pulse or, when that one is gone, by another. Both ways lead to the same shocker: the number of a cable key is checked against the one of the account, on linking and on making the key.

**A hub of this server** is a row of `connections` with the hash of a token and no account, so everything that holds for an account holds for it: its links, its deletion and the way `wifi`. The hub opens a WebSocket (`src/hubs.ts`) to a Durable Object of its own, `HubSession`, which passes on the orders of `DeviceSession` and decides nothing. No address leads to it but the one that the hub calls.

- The hub confirms no order. But it reads one message after the other and answers a ping at once, so there is a ping behind each order, and its answer says that the hub read both. It does not say that the shocker heard it, and neither do the other ways. A stop is confirmed like that too.
- The answers say nothing of which ping they are for, so they are counted. One that nobody asked for is left out, or it would confirm an order that is still to come.
- Without an answer in 1.5 seconds the order counts as one that may have been felt, and a stop goes right behind it: the network may still bring it, when USB plays something else or nothing does. Then it can be felt for a moment, although the stop over USB was confirmed. So while an answer is late the hub gets no other pulse, only stops. After 10 seconds without a word the socket is closed. Also when the answers go on being late for 10 seconds and it never caught up, because one that is lost leaves the count wrong for good. When the hub is back and the last stop was not confirmed, it gets a stop first.
- When its socket opens or closes, the session of each of its devices is told at once, so an output goes over to USB without waiting for its next pulse. If the database fails then, they are told again every 2 seconds.
- The token is looked at again before the socket opens, and only then does the one before close. So a token that has ended does not cut off the hub that has the new one. It is looked at with every ping too, in case nobody could tell the object that it ended.
- A new token does not end the one that the hub has. It waits in `hub_new_tokens` until the hub comes with it, and only then the older ones end and what is on stops. So whoever leaves a set-up in the middle, on a phone or a computer, leaves the hub as it was.
- A token that no hub came with ends after a day, checked when it is presented (`expiresAt`). The first one of a hub waits in `hub_new_tokens` too, and `connections` has a mark in place of its hash until then. It is a day and not minutes because a new hub may take hours to find a network. The Worker from before writes tokens without an end, for as long as somebody goes back to it. They are good until the first daily clean-up of the new one, which gives them a day too. The first token of a hub that was made by that Worker is in `connections` from the start, and nothing there says whether a hub came with it, so that one has no end. Removing the hub ends it.
- It is pinged every 40 seconds, because it looks for its server again after 90 without a ping. In between the object sleeps, and the socket stays.
- The socket is cut now and then: when Cloudflare updates its machines or moves the object, and after a deploy if the object is busy for 5 minutes on end ([lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/), [code updates](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/)). The hub comes back by itself, and nothing goes on meanwhile, because a pulse lasts a second at most.
- An order carries no time, so a hub cannot refuse one that the network held back, as a phone does. The messages keep their order, so a stop is always behind the pulse that it ends.
- Firmware 1.6.0 does not check the certificate of its server. Somebody who controls the network of the hub can pose as this server and send it orders that no grant check saw. It is the same with OpenShock.app. The next version of the firmware checks it.

When the level or mode changes, the session does not wait for the next renewal. It sends the new one once `changeMs` has passed since the last pulse, with the same permission check as any pulse. Levels that arrive faster than that are skipped, and the newest wins. The session also counts the requests of each way: each one, stops included, uses `changeMs` of the budget, and after 10 requests ahead of that pace new levels and new outputs wait. Stops and renewals never wait.

**A pulse does not wait for the database.** Its permission and its ways are read half a second before it is due (`know()`), because OpenShock and PiShock over HTTP leave no margin between pulses, and that read was a gap in each one. Every pulse is still checked against what is true when it leaves:

- Whatever changes a grant, a pause, a link or a cable calls `refresh()`, which throws away what was read. A pulse that was already using it reads again. So a change that does not call `refresh()` may let one more pulse go.
- What ends by time is not decided when it is read. `readAccess()` answers with a function, which looks at the clock when the pulse leaves.
- What was read more than a second ago, or for the token before, is not used.

### The requests of an account

OpenShock counts the 120 requests of a person for all of their devices together. So there is a Durable Object for each account, `AccountBudget`, named by the hash of its server and token. A session tells it each request after sending it, and gets back what all of them owe and how many others are in use (`src/budget.ts`).

- Nothing waits for that answer. It corrects what the session counted by itself, and holds until the next one. When the object fails or is slow, the session goes on with its own count, as for a device alone.
- With others in use, a pulse is renewed every 700 ms for each of the devices, and lasts as long: 1400 ms with two and 2100 ms with three. It gets no longer than that, because a pulse whose stop does not arrive goes on until it ends. With four or more there is a pause between pulses.
- When the levels change all the time, each device gets about its share of 100 changes a minute. A device alone keeps all of them. A rhythm that goes down to 0 takes a stop for each beat too, so it gets half: in a simulation two devices got a beat every 2.5 s, and one alone every 1.2 s.
- The session asks whether the hub is there less often too, and not while new levels wait.
- With up to six devices the busiest minute has 115 requests at most in the simulation of `src/budget.test.ts`, whatever they do, and the rest is for stops. With eight it can go over 120.
- It does not see other apps, nor that two tokens are of the same person.

A row in D1 for each pulse was ruled out, because each one would wait for it. Sessions that tell each other would need a list of who is on an account, and as many messages as devices.

A `hold` with level 0 during an output is a **rest**. The device is stopped at once and the output stays alive on heartbeats. The next level above 0 continues it with no new cooldown and no new audit row, and the duration limit keeps counting from the start. Without a running output it does nothing.

A hold ends on release, after 1500 ms without a heartbeat, on loss of access, or when the total duration cap is reached. Every output, timed commands included, also ends when the device session restarts, for example during a deploy: it is stopped and never taken up again. Durable Object alarms can fire late, so renewal checks elapsed time and shortens or ends output accordingly. On an explicit stop, the session retries provider stop up to three times. After a `429` of OpenShock it does not, because a moment later there are no requests left either ([how we know](drivers.md#openshock-over-the-network)). Nothing is known of the limit of PiShock, so there it does. A stop that goes behind a pulse still on its way goes in any case. If the provider still refuses or cannot be reached, the session reports `stop_failed` (`502`) and keeps `stopUnconfirmed: true` in state frames until a later stop succeeds. Every stop goes out while something runs, and also when nothing does, because another app may be using the device. The exception is somebody who goes on stopping what is stopped: after 5 at once and then one every 10 seconds, the others get the confirmation of the last stop, if that is less than 10 seconds old and nothing was sent since. After a stop that was not confirmed all of them go. An accepted stop is a provider API acknowledgement. The application has no independent sensor for physical output. PiShock is used with real hardware, over the network and over USB. A hub with OpenShock is used over USB. Its driver for OpenShock.app is experimental and has only been tested against a stand-in of its API.

## The vibration before a shock

A shock can have a vibration before it, so that it does not come as a surprise: 500 ms at 50, and the shock 1000 ms after it began (`WARNING` in `packages/core`). `DeviceSession` sends both, so it is the same from the web app, a widget, the API, MCP or a webhook. It never goes before a vibration or a sound.

Three places can ask for it, and the one that wants it most often wins: the device for everyone but its owner (`devices.warn`), the grant of one person, link, key, webhook or integration (`warn`), and whoever sends it (`warn` in the command, in the `hold` or in the shot of a per-device key). Nobody can make rarer what the owner asked for. `access()` puts the first two together, so `grant.warn` is what holds for that person. The owner's own shocks have one only when they ask for it.

A device has its own value (`devices.ownWarn` = 1, where `warn` may also be null, for none) or follows the general one of its owner (`users.warn`). For one that follows, `devices.warn` is a copy, written in the same transaction as the general one and when a device is added or goes back to following, so whoever checks a command reads one row, as with the general permissions. A change of the general one refreshes the session of every device that follows it.

The time since the last one is counted for each person, and for each public link as a whole, from the shock that followed it. It survives a restart. Shocks of one output less than 3 seconds apart, such as those of a rhythm, are one shock. After a longer rest, the next one may need another vibration.

Between the vibration and the shock the state has `warning: true`. A release, a stop, a rest, a pause or lost access in that second means no shock. If the vibration does not reach the device, the shock is not sent either. When the vibration is refused and the shock is weaker than it, it is tried once more at the level of the shock, because the provider may have a lower limit of its own. A vibration that somebody asks for stays under their `maxIntensity`, and one that the owner asks for does not, so that it is always felt. The time asked for, `maxDuration` included, begins with the shock.

## History

`audit_log` has a row for every command, refused ones and stops included, and keeps it for 30 days. What nobody felt, which is a refused command or a stop with nothing running, is written 20 times for each person on a device and then once a minute, so that nobody can fill it. A public link counts as one person. The answer is the same without the row. The owner reads the ones that reached the device as its history. A row is written when the first pulse arrives, with who sent it as the owner knew them then (`who`, `name`, `app`), so a name does not change later or go away when the owner removes the person. Someone who deletes their account takes their rows with them, and a device or a space takes those of its devices. Nothing is written of a device or a person that is gone, so what ends because of the deletion leaves no row. Reading leaves out what is older than 30 days, in case the daily clean-up is late.

D1 cuts a query or a whole batch off after 30 seconds and undoes it, and [asks for deletions of about 1,000 rows](https://developers.cloudflare.com/d1/platform/limits/). So rows are erased in parts, before the transaction that deletes the account, and only what was written meanwhile goes in it. No index leads to what a person did in the devices of others, so deleting an account goes through the whole table, 5,000 rows at a time. When an output ends, its row gets the highest level and the real duration. A new mode during a hold is a new row, so a shock never hides behind the vibration it began as. The vibration before a shock has no row, unless the shock never came. A restart between the first pulse and the next save leaves a row without a duration.

Each use also wakes the phones that show the owner's notification: at once for the first, and then at most every 10 seconds, because each phone reads the device and that may also ask the provider. A hold that went higher than it began wakes them again when it ends.

## Connections

Owners store write-only PiShock or OpenShock credentials under a space. Connection configs and device links are encrypted in D1 with AES-256-GCM using `CREDENTIALS_KEY` and per-row authenticated data. D1 foreign keys enforce space and provider boundaries on both sides of a link. An OpenShock account may be of somebody's own server (`server`, sealed with the token). A person typed that address and the Worker calls it, so it has to be `https` with a public name, not the name of this Worker, and has to say that it is OpenShock before the token goes there. Redirects are not followed, an answer has 3 seconds and 256 KiB, and an error never shows what was answered. The driver has the same limits for every OpenShock account. A slow server cannot hold back a stop over USB, because each way is told on its own.

**The secret of a cable key** opens the relay, reads the device and puts it on, so it is not left where it can be copied. The Android app has it in the Keystore. A browser has nothing like that, so a computer keeps only the id of the key and which shocker it is, and has the secret in the memory of the page (`apps/web/src/cable/server.ts`). When the page opens it asks for another one for the same key, and the one before ends. So no keys pile up, the set-up stays, and no provider is asked for the number again. Only the tab that has the port asks, or a second tab would take the relay from the first. Signing out ends the keys of that browser. Without a network it does so after 3 seconds all the same, and they end the next time that this person signs in there.

A hub that was flashed with the other firmware stays the same device (`PATCH /devices/:id` with `kind`). Its keys for a cable go, because the number of the shocker and the pace belong to the firmware. An account has to be unlinked first.

Deleting a connection or unlinking a device stops active output first (refusing with `409 stop_unconfirmed` unless `?force=true` is passed), unless it can go on over USB. A device without any way left falls back to the simulator.

## Web client and planned work

How it looks and speaks is in [The interface](../CONTRIBUTING.md#the-interface). The Preact PWA (`apps/web`) builds with Vite and is bundled into the Worker's static assets. It loads `CLERK_PUBLISHABLE_KEY` from `GET /config` at runtime, connects to `/api/v1/*` and `/api/v1/devices/:id/live`, includes connection/shocker linking, member/guest grants, and both mini-games (Roulette and Guess), and keeps an offline `?demo` mode. It is in Spanish and English: `src/ui/language.ts` settles the language when the page opens, and every text is written in both, side by side, with `t(es, en)`.

Several devices can follow one print. The page keeps one live link per device: the first device leads, and the others get the same mode and level, each clamped to its own cap. A device that is refused or cut stays out until the next touch while the rest go on. The Worker sees independent holds, so every grant is checked as usual.

`/?widget=<id>&state=<nonce>` is the page the Android widget opens to choose what its button sends. It creates a per-device key and hands it back to the app (see [Android](android.md)).

A heart-rate band can drive the print (`control/heart.ts`). The page reads the standard Bluetooth Heart Rate service through Web Bluetooth, which exists in Chrome and Edge on Android and desktop but not in Safari or Firefox, so the option only appears where it works. A rule turns each reading into a level: a beat per heartbeat, a level that grows with the pulse, or a fixed level above or below a limit. The result goes through the same hold as a finger. Readings stay in the page and are never sent to the Worker. With no reading for five seconds the output rests, and it goes on when readings return.

`/?button` is the same page without the app. It ends in the address `/b/<key>`, where a `POST` sends the fixed shot of the key, or a stop when it has none. It is meant for Apple's Shortcuts, since there is no native iOS app. Other methods get `405`, so a link preview cannot press it.

### What the page loads, and new versions

The page opens with what Control and signing in need. The other screens are files of their own (`screens/later.ts`), which come one at a time once the page is quiet, never under a finger, or when somebody opens one before that. Zod carries a generator of JSON Schema that only MCP uses, and `vite.config.ts` leaves it out.

The names of the files say what is in them, and the page has an import map from the names in the code to those of the files. So a file that changes does not change the names inside the others, and a new version is only what changed. For browsers without import maps, each name in the code is also a small file that leads to the real one, and refuses to load in a page of another version.

A tab may stay open for weeks, and a server only has the files of its last version. For any other it answers with the page.

- `sw.js` has one cache for each version. It copies what did not change from the one before. A tab holds a lock with the name of its version, and its cache stays until the last of those tabs is gone, so an old tab still opens screens that it never had, also without a network. The Spanish of the sign-in form is kept from the first time that somebody needs it.
- The page looks for a new version when it comes back after 10 minutes, when the network does, and every hour (`control/version.ts`). `data-build` in the page says which version it is.
- It goes to the new one by itself only when nothing is lost: on the first screen of a page, with nothing sent or being typed, no sheet open, no game begun and no band connected, a minute after the last touch, or 10 seconds when it is hidden. The first visit does not load again.
- Loading again unplugs the hub on the USB of a computer for a moment, and its keys get other secrets. So there it waits for a minute without a pulse, and does not do it out of sight: if the page did not come back, because the person has to sign in again, nobody would know that the hub is out.
- Until then a strip offers it. A tab without a service worker that asks for a file that is gone goes to the new version then, with the same care for the hub.

Without a network the installed app still opens, says so, and loads by itself when the server answers again. Nothing is queued to be sent later. `browser/update.test.mjs` has what an old tab, a new version and no network do together.
