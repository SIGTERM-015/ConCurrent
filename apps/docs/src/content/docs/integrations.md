---
title: Integrations
description: The REST API, the MCP server and inbound webhooks that connect other software to the remote, and what is still planned.
status: partial
---

Every integration reaches a device through the same grant check and `DeviceSession` Durable Object as the web app. A command from the REST API, the MCP server or a webhook is clamped or refused by the same rules and written to the same audit log. When a device is linked to a PiShock or OpenShock connection, commands are sent to the real provider API (as short renewed pulses); unlinked devices use the built-in simulator. The PiShock driver is used with real hardware. The OpenShock driver has only been tested against a stand-in of its API.

## REST API and OpenAPI

Built. The REST API covers spaces, devices, provider connections, shocker listing and linking, members, grants, invitations, commands, stop and a live WebSocket. `GET /openapi.json` describes the REST routes. Requests use a Clerk session token or a guest invitation token. See the [Worker API reference](../api/). API keys scoped by grant remain planned.

## MCP server

Built. The [MCP server](../mcp/) at `/mcp` gives AI agents six tools: list devices, read state, send a command, stop, list members and set a grant. It uses the same bearer token as the REST API and reaches the real device when linked.

## Inbound webhooks

Built. An owner creates a [webhook](../webhooks/) for one device. Another service sends signed JSON events, and rules turn them into commands inside the webhook's own grant, which starts with every mode off. Commands reach the real device when linked.

## Sports bands

Any band or chest strap that shares its pulse over the standard Bluetooth Heart Rate service can drive the print. On many wristbands you first turn on an option with a name like "share heart rate" or "heart rate broadcast".

1. Open ConCurrent in Chrome or Edge, on Android or on a computer. Safari and Firefox have no Web Bluetooth, so the option is not shown there.
2. On **Control**, choose **Heart** and tap **Connect band**.
3. Choose what the pulse does, and tap the print to start and to stop.

| Rule | What it does |
| --- | --- |
| **Beats** | One hit with each heartbeat, stronger the faster it beats |
| **Gradual** | A continuous level that grows with the pulse |
| **Above** | The chosen level while the pulse is above the limit |
| **Below** | The chosen level while the pulse is below the limit |

Everything stays within the grant, like any other touch. Readings stay in the page and are not sent or stored. It has been tested with a simulated band only.
