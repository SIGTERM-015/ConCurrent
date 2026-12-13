---
title: MCP server
description: Let an AI agent use the remote through the Model Context Protocol, inside the grant of the person it acts for.
---

The Worker serves a Model Context Protocol (MCP) server at `/mcp`. An agent connected to it can list devices, read their state, send commands and stop them. Every tool is a call to the [REST API](https://github.com/SIGTERM-015/ConCurrent/blob/main/docs/api.md) with the caller's own token, so it passes the same grant check, the same device session and the same audit log. There is no second path to a device.

The device session is simulated today. A command reaches the simulator, not a real PiShock or OpenShock device.

## Connect

Use the Streamable HTTP transport with the URL `https://<your worker>/mcp`. Send the same bearer token as the REST API in the `Authorization` header: a Clerk session token or a guest invitation token. A request without a valid token gets HTTP 401.

The server speaks protocol revision `2026-07-28`, where every request carries its version, and answers `server/discover`. Older clients that open with `initialize` (revisions `2025-03-26` to `2025-11-25`) work too. The server keeps no session and returns every response as one JSON object. `GET` and `DELETE` on `/mcp` return HTTP 405.

## Tools

| Tool | What it does | Who may call it |
| --- | --- | --- |
| `list_devices` | Lists the devices the caller can see. | Anyone signed in |
| `get_device_state` | Reads the requested level, the acknowledged level and when it was acknowledged. | Anyone with `view` |
| `send_command` | Sends `mode` (`vibrate`, `sound` or `shock`), `intensity` (0 to 100) and `durationMs`. | Within the caller's grant |
| `stop` | Stops output at once. | Anyone with `view`, even during a cooldown |
| `list_members` | Lists the members of a space. | The space owner |
| `set_grant` | Creates or replaces one member's grant on one device. | The device owner |

The tool descriptions tell the agent that the device is worn by a real person and that the server enforces limits. A refused command comes back as a tool result with `isError: true` and the reason, such as `mode_denied` or `cooldown`. The agent can read it and adjust. A clamped command succeeds at the clamped level.

## Limits

- An agent can do exactly what its token can do. Give an agent a guest invitation with a narrow grant rather than your own session.
- MCP clients should ask a human before each tool call that sends a command. Most clients do this by default.
- There are no API keys yet. A Clerk session token expires quickly, so long-running agents need a guest token for now.
