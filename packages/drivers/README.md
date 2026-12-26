# @concurrent/drivers

PiShock and OpenShock over HTTP, with standard `fetch` only.

```ts
const driver = createDriver(account, remoteId);
await driver.send({ mode: 'vibrate', intensity: 20, durationMs: driver.timing.pulseMs });
await driver.stop();
await listShockers(account); // what the account can use, and why something cannot be used
```

`account` and `remoteId` follow `AccountSchema` and `RemoteIdSchema` in `@concurrent/core`. Errors are safe to show: they never contain credentials or provider response bodies.

## PiShock

Source: the [PiShock Public API v1 specification](https://api.pishock.com/swagger/v1/swagger.json). The older `do.pishock.com` API [no longer answers](https://github.com/zerario/Python-PiShock/issues/14).

- Commands go to `POST /Shockers/OperateById/{id}` or `POST /Shockers/OperateByShare/{code}`. Duration is 16 to 15000 ms. Success is HTTP 204.
- The hub needs V3 firmware. Others answer 406.
- The username goes in `X-PiShock-UserId`. The specification does not say what the header takes with an API key. This follows an [existing client](https://github.com/zerario/Python-PiShock/pull/15) whose author reports it working.
- There is no stop. `stop()` sends the shortest vibration at intensity 0, and nothing documents that it cuts a running pulse. Send short pulses and stop renewing them.
- There is no way to ask whether a hub is online.

## OpenShock

Source: the [OpenShock API specification](https://api.openshock.app/openapi.json) and its [rate limiter](https://github.com/OpenShock/API/blob/develop/Common/Utils/RateLimitPartitions.cs).

- Commands go to `POST /2/shockers/control`. Duration is 300 to 65535 ms. `Stop` is a real command.
- A user has 120 requests per minute across every app, and stops count. `timing` uses 50 of them.
- The token needs the `shockers.use` permission.

Neither driver has been tried on real hardware.
