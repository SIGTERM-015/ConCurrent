---
title: Quick start
description: Run the Worker locally and read its version from the health endpoint.
---

You can run the Worker without a device or a Clerk account. Its only application endpoint today is `GET /healthz`.

## Start the Worker

Use a current Node 22 patch release and pnpm 11. From the repository root, install the locked dependencies and start the local server.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

The development script starts the Cloudflare CLI (`cf dev`). Open the local address it prints and append `/healthz` to the URL.

## Read the response

With the default local configuration, the response is:

```json
{"ok":true,"name":"concurrent","version":"0.0.0-dev","channel":"dev"}
```

The release workflow supplies the version for published builds. On a deployment, this same endpoint tells you which version is running and whether it belongs to the nightly or stable channel. See [releases and channels](../releases/).

Sign-in, device pairing and the remote interface are planned. The [roadmap](../roadmap/) tracks their status.
