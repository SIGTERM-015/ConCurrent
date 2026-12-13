---
title: Integrations
description: The REST API, the MCP server and inbound webhooks that connect other software to the remote, and what is still planned.
status: partial
---

Every integration reaches a device through the same grant check as the app. A command from the REST API, the MCP server or a webhook is clamped or refused by the same rules and is written to the same audit log. The device session is simulated today: commands reach a simulator, not a real device.

## REST API and OpenAPI

Built. The REST API covers spaces, devices, members, grants, invitations, commands, stop and a live WebSocket. `GET /openapi.json` describes it. Requests use a Clerk session token or a guest invitation token. See the [API reference](https://github.com/SIGTERM-015/ConCurrent/blob/main/docs/api.md). API keys scoped by grant are planned.

## MCP server

Built. The [MCP server](../mcp/) at `/mcp` gives AI agents six tools: list devices, read state, send a command, stop, list members and set a grant. It uses the same bearer token as the REST API.

## Inbound webhooks

Built. An owner creates a [webhook](../webhooks/) for one device. Another service sends signed JSON events, and rules turn them into commands inside the webhook's own grant, which starts with every mode off.

## Sports bands

Planned. The plan includes heart-rate readings from sports bands, such as a Mi Band, as inputs to rules. A reading could trigger a vibration within an existing grant. Supported models and pairing steps have yet to be specified.
