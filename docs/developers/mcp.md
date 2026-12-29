# MCP server

The Worker serves a Model Context Protocol (MCP) server at `/mcp`. An agent connected to it can list devices, read their state, send commands and stop them. Every tool calls the [Worker API](api.md) with the caller's own token, so it passes the same grant check, the same `DeviceSession` Durable Object and the same audit log. There is no second path to a device.

What an agent sends reaches the real device, as [short pulses that are renewed](architecture.md#device-sessions-and-pulses), or the simulator when the device has no way to a hub.

## Connect

Give your assistant the address `https://<your worker>/mcp`. If it supports MCP authorization it opens ConCurrent, where you sign in and choose the devices and the limits. It then shows up in **Access**, in **Integrations** under **MCP**, where you can change what it may do on each device, switch it off or remove it. One that you authorised before **MCP** was there, or that does not say that it wants `/mcp`, is under **OAuth**. See [OAuth for integrations](oauth.md).

For a program without that, use the Streamable HTTP transport and send the same bearer token as the REST API in the `Authorization` header: a key made for the program (`cc_sk_<code>`), a Clerk session token or the token of a public link. Per-device keys (`ck_...`) are not accepted on `/mcp`. A request without a valid token gets HTTP 401, with the address of the authorization metadata in `WWW-Authenticate`.

To make a key, open **Integrations** in **Access**, tap **Create key**, choose the devices and what it may do, and copy the address and the key (`cc_sk_<code>`). It has its own grant, can be paused or changed at any time, and stops working the moment you revoke it. It cannot be opened as a link.

The server speaks protocol revision `2026-07-28`, where every request carries its version, and answers `server/discover`. Older clients that open with `initialize` (revisions `2025-03-26` to `2025-11-25`) work too. The server keeps no session and returns every response as one JSON object. `GET` and `DELETE` on `/mcp` return HTTP 405.

## Tools

| Tool | What it does | Who may call it |
| --- | --- | --- |
| `list_devices` | Lists the devices the caller can see. | Anyone signed in |
| `get_device_state` | Reads the current state frame: `simulated`, `mode`, `requestedLevel`, `acknowledgedLevel`, `lastAckAt`, `stopUnconfirmed`, `busy`, `warning` and `way`. | Anyone with `view` |
| `send_command` | Sends `mode` (`vibrate`, `sound` or `shock`), `intensity` (0 to 100) and `durationMs`, with an optional `warn` to vibrate before a shock. | Within the caller's grant |
| `stop` | Stops output for everyone on the device at once. | Anyone with `view`, even during a cooldown |
| `list_members` | Lists the members of a space. | The space owner. Not offered to an integration |
| `set_grant` | Creates or replaces one member's grant on one device. | The device owner. Not offered to an integration |

The tool descriptions tell the agent that the device is worn by a real person and that the server enforces limits. A refused command comes back as a tool result with `isError: true` and the reason, such as `mode_denied` or `cooldown`. The agent can read it and adjust. A clamped command succeeds at the clamped level.

## Limits

- An agent can do exactly what its token can do. Give an agent its own key with a narrow grant rather than your own session.
- MCP clients should ask a human before each tool call that sends a command. Most clients do this by default.
- A Clerk session token expires in a minute. Use a key for anything that runs longer.
