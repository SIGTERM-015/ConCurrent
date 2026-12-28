---
title: For agents
description: How an AI agent connects to ConCurrent, sends its first command, reads refusals and finds these docs as Markdown.
---

This page is written for an AI agent that uses a device for someone, and for whoever sets one up. It is also at `agents.md`, like every other page.

## Give this to your agent

```text wrap
Read https://docs.concurrent.sigterm.vodka/agents.md and connect to my ConCurrent server at https://<your server>/mcp.
```

An assistant with MCP support opens ConCurrent in the browser, where you sign in and choose the devices, the modes and the limits. For any other program, open **Access**, **Advanced**, **+ Create key** and give it the key.

## Pick a way in

| You have | Use |
| --- | --- |
| An MCP client | `https://<your server>/mcp`. It asks for authorisation by itself. See [MCP server](../mcp/) |
| A key, `cg_…` | The REST API or `/mcp`, with `Authorization: Bearer <key>`. See [Worker API](../api/) |
| A program for other people | [OAuth](../oauth/), so each person gives access without a key |
| Events from another service | [Inbound webhooks](../webhooks/) |

`GET /llms.txt` on any ConCurrent server gives these addresses for that server, its version and the docs that match it.

## Send a command

With MCP, call `list_devices`, then `send_command`:

```json
{ "deviceId": "<id>", "mode": "vibrate", "intensity": 20, "durationMs": 1000 }
```

With REST, it is the same command:

```sh
curl https://<your server>/api/v1/devices \
  -H "Authorization: Bearer $CONCURRENT_KEY"

curl https://<your server>/api/v1/devices/$DEVICE_ID/commands \
  -H "Authorization: Bearer $CONCURRENT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"mode":"vibrate","intensity":20,"durationMs":1000}'
```

- `mode` is `vibrate`, `sound` or `shock`.
- `intensity` goes from 0 to 100. `durationMs` is in milliseconds. In a grant, `maxDuration` and `cooldown` are in seconds.
- `GET /api/v1/devices` includes your `grant` for each device. Read it to know what you may do before you try.
- What goes over the grant is lowered to its limit and still succeeds. Tell the person what was sent, not what you asked for: `requestedLevel` in the answer has it.
- `warn` in a shock sends a short vibration a second before it: `0` always, or at most once every that many seconds. When your `grant` has `warn`, the owner already asks for it and you do not have to do anything. The answer comes after the shock.
- Something that changes all the time, such as a game, uses the [live socket](../api/#websocket) instead of many commands.

To stop, call the `stop` tool or `POST /api/v1/devices/{deviceId}/stop`. It works during a cooldown and while someone else is using the device.

## Read a refusal

REST answers `{ "error": "<code>" }`. MCP answers a result with `isError: true` and the same code. A refusal is an answer, not a failure, so sending it again at once does not change it.

| Code | What it means | What to do |
| --- | --- | --- |
| `not_worn` | Nobody is wearing the device | Say so. The owner changes it in the app |
| `mode_denied` | That mode is off for you | Use another one or ask the owner |
| `cooldown` | The pause between two commands has not ended | Wait `cooldown` seconds |
| `busy` | Someone else is using it | Try later |
| `paused` | The owner paused you or the device | Wait for them |
| `outside_schedule`, `expired` | Your access is not open now | Ask the owner |
| `unauthorized` | The key or token is wrong, ended or revoked | Refresh the token, or ask for access again |
| `stop_failed` | The provider did not confirm the stop | Send the stop again and tell the person |

## Read these docs

| Address | What it has |
| --- | --- |
| [`llms.txt`](https://docs.concurrent.sigterm.vodka/llms.txt) | Every page with one line about each |
| [`llms-full.txt`](https://docs.concurrent.sigterm.vodka/llms-full.txt) | Every page in one file |
| `<page>.md` | One page as Markdown, such as [`api.md`](https://docs.concurrent.sigterm.vodka/api.md) |
| `/openapi.json` on a server | Every REST operation with its schemas |

There are two versions. Stable is at `https://docs.concurrent.sigterm.vodka/` and nightly at `https://docs.concurrent.sigterm.vodka/nightly/`, with the same names. Read the one of the server you use: `GET /healthz` answers with its `channel`.

To change the code of ConCurrent, start with [`AGENTS.md`](https://github.com/SIGTERM-015/ConCurrent/blob/main/AGENTS.md) in the repository.
