---
title: Integrations
description: Planned ways to connect events, API clients and heart-rate readings to the Worker.
status: planned
---

These interfaces are planned. The [health endpoint](../quick-start/) is the only Worker endpoint available today.

## Inbound webhooks

A webhook will accept an event from another service. Its configuration will associate a secret and a payload mapping with the device. The owner will decide who can create webhooks through the device grant.

## REST API and OpenAPI

A REST API will expose the remote's operations to other clients. The plan includes an OpenAPI description at `/openapi.json` and API keys scoped by grant. There is no published schema or device endpoint yet.

## MCP server

The planned Model Context Protocol (MCP) server will expose the same operations as tools. The Worker will check each device command against the caller's grant before forwarding it.

## Sports bands

The plan includes heart-rate readings from sports bands, such as a Mi Band, as inputs to rules. A reading could trigger a vibration within an existing grant. Supported models and pairing steps have yet to be specified.
