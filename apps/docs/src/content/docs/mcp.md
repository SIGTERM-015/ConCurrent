---
title: MCP server
description: Let an AI agent use the remote through the Model Context Protocol, inside the grant of the person it acts for.
---

The Worker serves a Model Context Protocol (MCP) server at `/mcp`. An agent connected to it can list devices, read their state, send commands and stop them. Every tool calls the [Worker API](../api/) with the caller's own token, so it passes the same grant check, the same `DeviceSession` Durable Object and the same audit log. There is no second path to a device.

When a device is linked to a PiShock or OpenShock connection, MCP commands reach the real device (delivered as short renewed pulses; on PiShock, where the HTTP API has no documented stop, output ends when pulses stop being renewed). Unlinked devices use the built-in simulator. The PiShock driver is used with real hardware. OpenShock support is experimental and has only been tested against a stand-in of its API.

## Connect

Give your assistant the address `https://<your worker>/mcp`. If it supports MCP authorization it opens ConCurrent, where you sign in and choose the devices and the limits. It then shows up under **Access**, **Advanced**, **Integrations**, where you can change it, switch it off or remove it. See [OAuth for integrations](../oauth/).

For a program without that, use the Streamable HTTP transport and send the same bearer token as the REST API in the `Authorization` header: a key made for the program (`cg_<code>`), a Clerk session token or the token of a public link. Per-device keys (`ck_...`) are not accepted on `/mcp`. A request without a valid token gets HTTP 401, with the address of the authorization metadata in `WWW-Authenticate`.

To make a key, open **Access**, **Advanced**, **+ Create key**, choose what it may do and copy the address and the key (`cg_<code>`). It has its own grant, can be paused or changed at any time, and stops working the moment you revoke it. It cannot be opened as a link.

The server speaks protocol revision `2026-07-28`, where every request carries its version, and answers `server/discover`. Older clients that open with `initialize` (revisions `2025-03-26` to `2025-11-25`) work too. The server keeps no session and returns every response as one JSON object. `GET` and `DELETE` on `/mcp` return HTTP 405.

## Tools

| Tool | What it does | Who may call it |
| --- | --- | --- |
| `list_devices` | Lists the devices the caller can see. | Anyone signed in |
| `get_device_state` | Reads the current state frame: `simulated`, `mode`, `requestedLevel`, `acknowledgedLevel`, `lastAckAt`, `stopUnconfirmed`, `busy` and `warning`. | Anyone with `view` |
| `send_command` | Sends `mode` (`vibrate`, `sound` or `shock`), `intensity` (0 to 100) and `durationMs`, with an optional `warn` to vibrate before a shock. | Within the caller's grant |
| `stop` | Stops output for everyone on the device at once. | Anyone with `view`, even during a cooldown |
| `list_members` | Lists the members of a space. | The space owner. Not offered to an integration |
| `set_grant` | Creates or replaces one member's grant on one device. | The device owner. Not offered to an integration |

The tool descriptions tell the agent that the device is worn by a real person and that the server enforces limits. A refused command comes back as a tool result with `isError: true` and the reason, such as `mode_denied` or `cooldown`. The agent can read it and adjust. A clamped command succeeds at the clamped level.

## Limits

- An agent can do exactly what its token can do. Give an agent its own key with a narrow grant rather than your own session.
- MCP clients should ask a human before each tool call that sends a command. Most clients do this by default.
- A Clerk session token expires in a minute. Use a key for anything that runs longer.
