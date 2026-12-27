---
title: Integrations
description: The REST API, scoped API keys, MCP server, inbound webhooks and Bluetooth heart-rate bands.
---

Every integration reaches a device through the same grant check and `DeviceSession` Durable Object as the web app. A command from the REST API, the MCP server or a webhook is clamped or refused by the same rules and written to the same audit log. When a device is linked to a PiShock or OpenShock connection, commands are sent to the real provider API (as short renewed pulses); unlinked devices use the built-in simulator. The PiShock driver is used with real hardware. OpenShock support is experimental and has only been tested against a stand-in of its API.

## REST API and OpenAPI

The REST API covers spaces, devices, provider connections, shocker listing and linking, members, grants, invitations, per-device keys, worn notifications, commands, stop and a live WebSocket. `GET /openapi.json` describes every REST route.

Authenticate with a Clerk session token, a public-link token, a scoped API key (`cg_<code>`) created in **Access → Advanced → + Create key**, a per-device key (`ck_...`) for single-device buttons and widgets, or the token that a person gave to an [integration](../oauth/) (`co_...`). See the [Worker API reference](../api/).

## Integrations for other people

A program made for other people does not ask them for a key. It sends them to ConCurrent, they choose the devices and the limits, and it gets its own tokens. See [OAuth for integrations](../oauth/).

## MCP server

The [MCP server](../mcp/) at `POST /mcp` gives AI agents six tools: `list_devices`, `get_device_state`, `send_command`, `stop`, `list_members` and `set_grant`. Assistants can connect with only its address. Programs can use a Clerk session token or a `cg_` key. It reaches the real device when linked.

## Inbound webhooks

An owner creates a [webhook](../webhooks/) for one device. Another service sends signed JSON events to `POST /hooks/{webhookId}`, and rules turn them into commands inside the webhook's own grant, which starts with every mode off. Commands reach the real device when linked.

## Sports bands

Any band or chest strap that shares its pulse over the standard Bluetooth Heart Rate service can drive the print. On many wristbands you first turn on an option with a name like "share heart rate" or "heart rate broadcast".

1. Open ConCurrent in Chrome or Edge, on Android or on a computer. Safari and Firefox have no Web Bluetooth, so the option is not shown there.
2. On **Control**, choose **Heart** and tap **Connect band**.
3. Choose what the pulse does, adjust the dials and tap the print to start and to stop.

| Rule | What it does |
| --- | --- |
| **Beats** | One hit with each heartbeat, stronger the faster it beats |
| **Gradual** | A continuous level that grows with the pulse |
| **Above** | The chosen level while the pulse is above the limit (50 to 190 bpm) |
| **Below** | The chosen level while the pulse is below the limit (50 to 190 bpm) |

Everything stays within the grant, like any other touch. Readings stay in the page and are never sent or stored. If no reading arrives for five seconds, output rests until readings return. It has been tested with a simulated band only.
