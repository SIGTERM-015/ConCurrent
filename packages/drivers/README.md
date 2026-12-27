# @concurrent/drivers

PiShock and OpenShock with standard `fetch` only. PiShock also uses its real-time broker, through the WebSocket that `fetch` returns in a Worker.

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
- HTTP has no stop. There `stop()` sends the shortest vibration at intensity 0, and nothing documents that it cuts a running pulse. Send short pulses and stop renewing them.
- There is no way to ask whether a hub is online.

### Broker

`wss://broker.pishock.com/v2` carries commands with less delay. The driver connects in the background after the first command, which goes over HTTP. It closes the connection after 30 s without use. `warm()` opens it before any command and keeps it open, which the web app asks for while it is in view.

`keepAwake()` is for a device that is worn. It does what `warm()` does and, after 60 s in which the shocker heard nothing, sends it a vibration at 0 for 300 ms, only through the broker and with `r: false`. A shocker that hears nothing falls asleep and is slow to answer. The [firmware of OpenShock's hubs](https://github.com/OpenShock/Firmware/blob/025b4436f8e1dd7abc20e83e7c9d1cca50bfd1fd/src/CommandHandler.cpp) does the same by itself, so its driver has no `keepAwake()`. That PiShock's hubs pass it on is not documented, and neither is whether it shows in PiShock's log. A [Petrainer 998DR](https://github.com/OpenShock/Firmware/issues/432) is reported to take a level of 0 for 100.

| Fact | How we know |
| --- | --- |
| The URL carries `Username` and `ApiKey`. `PING` answers `PONG`, and a published command answers `Publish successful.` | [Documented](https://docs.pishock.com/pishock/api-documentation/websocket-api-documentation.html) |
| Channels are `c{hub}-ops` for an own shocker and `c{hub}-sops-{code}` for a share. Modes are `s`, `v`, `b`, `e` | Documented |
| `e` ends an output. The PiShock website sends it with duration 0 and `r: true` when a held button is released | Seen in the published code of [pishock.com](https://pishock.com/) |
| While a button is held the website sends a new command every 2.5 s, each 2 s (shock) or 10 s (others) long, with `l.h` and `r` true | Seen in the same code |
| `r: true` makes the hub replace the running command | Seen in two clients: [pishock-zap-fabric](https://github.com/ScoreUnder/pishock-zap-fabric) calls the field `replace`, and [pishock-flipper-bridge](https://github.com/ipechman/pishock-flipper-bridge), which stands in for a hub, does that. The documentation calls it "repeating" and says to always send true |
| A hub ignores commands under 100 ms | Seen in pishock-flipper-bridge only |
| An answer means that the broker published the command, not that the hub got it. It does not report the limits set in PiShock | Inferred |

- `l.h` is sent as false. It marks a button held with long commands, and what a hub does with it is not known.
- The hub id, the user id and the limits come from `GET /Shockers` or `GET /Share/GetShared`, and `GET /Account`. They are read again every 30 s of use. A command above a limit goes over HTTP, which refuses it and says why.
- When the broker does not connect, answers an error, or says nothing for 600 ms, the same command goes over HTTP and so does everything after it. The driver tries the broker again after 30 s.
- `stop()` sends `e`. Without an answer in 250 ms it sends the HTTP stop too.
- The URL holds the key, so `broker.ts` never lets an error or an answer out.

## OpenShock

Source: the [OpenShock API specification](https://api.openshock.app/openapi.json) and its [rate limiter](https://github.com/OpenShock/API/blob/develop/Common/Utils/RateLimitPartitions.cs).

- Commands go to `POST /2/shockers/control`. Duration is 300 to 65535 ms. `Stop` is a real command.
- A user has 120 requests per minute across every app, and stops count. `timing` uses 50 of them, and up to 100 while the level keeps changing.
- The token needs the `shockers.use` permission.

### Why not the live gateway

OpenShock has a [live control gateway](https://github.com/OpenShock/API/blob/develop/LiveControlGateway/Controllers/LiveControlController.cs): `GET /2/devices/{hub}/lcg` gives its address, and `/1/ws/live/{hub}` takes frames `{"RequestType":"Frame","Data":{"Shocker","Type","Intensity"}}`, up to 10 a second. It would remove the request limit. This driver does not use it, for reasons seen in its code:

- An accepted frame gets no answer, so a lost command cannot be told from a delivered one and there is no safe moment to fall back to HTTP.
- A frame lasts 250 ms. Something would have to repeat it all the time between two permission checks, which is a second sender that every stop has to beat.
- An HTTP `Stop` does not clear the last frame, so the gateway can go on for up to about 500 ms after it. Every stop would need both ways.
- The gateway pings every 5 s and expects a pong, and shares need a separate live permission.

The PiShock driver is used with real hardware. The OpenShock driver has only been tested against a stand-in of its API.
