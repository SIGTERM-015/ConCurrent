# PiShock and OpenShock

What each one takes, and how we know it.

Over the network it is `packages/drivers`, with standard `fetch` only. PiShock also uses its real-time broker, through the WebSocket that `fetch` returns in a Worker.

```ts
const driver = createDriver(account, remoteId);
await driver.send({ mode: 'vibrate', intensity: 20, durationMs: driver.timing.pulseMs });
await driver.stop();
await listShockers(account); // what the account can use, and why something cannot be used
```

`account` and `remoteId` follow `AccountSchema` and `RemoteIdSchema` in `@concurrent/core`. Errors are safe to show: they never contain credentials or provider response bodies. `unsure` in the answer of `send()` means that the command failed but may have been felt all the same.

## PiShock over the network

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

## OpenShock over the network

Source: the [OpenShock API specification](https://api.openshock.app/openapi.json) and its [rate limiter](https://github.com/OpenShock/API/blob/develop/Common/Utils/RateLimitPartitions.cs).

- Commands go to `POST /2/shockers/control`. Duration is 300 to 65535 ms. `Stop` is a real command.
- A user has 120 requests per minute across every app, and stops count. `timing` uses 50 of them, and up to 100 while the level keeps changing. Several devices of one account [share them](architecture.md#the-requests-of-an-account).
- The minute is a sliding window of six parts, and there is no queue: over the limit it answers 429 at once. So another try a moment later gets the same (read in the code of the limiter, December 2026).
- The token needs the `shockers.use` permission.
- It accepts a command for a hub that is offline as if it had arrived. `status()` says whether the hub is there, for an own shocker.
- An account with a `server` sends everything there. `greetOpenShock()` asks an address whether it is OpenShock (`GET /1`), without a token. No redirect is followed, and an answer has 3 seconds and 256 KiB.
- `radioOf()` reads `rfId` and `model` from `GET /1/shockers/{id}`, which a hub has to be told with each order over a USB cable. The API writes `PetTrainer` where the hub expects `petrainer`.

### Why not the live gateway

OpenShock has a [live control gateway](https://github.com/OpenShock/API/blob/develop/LiveControlGateway/Controllers/LiveControlController.cs): `GET /2/devices/{hub}/lcg` gives its address, and `/1/ws/live/{hub}` takes frames `{"RequestType":"Frame","Data":{"Shocker","Type","Intensity"}}`, up to 10 a second. It would remove the request limit. This driver does not use it, for reasons seen in its code:

- An accepted frame gets no answer, so a lost command cannot be told from a delivered one and there is no safe moment to fall back to HTTP.
- A frame lasts 250 ms. Something would have to repeat it all the time between two permission checks, which is a second sender that every stop has to beat.
- An HTTP `Stop` does not clear the last frame, so the gateway can go on for up to about 500 ms after it. Every stop would need both ways.
- The gateway pings every 5 s and expects a pong, and shares need a separate live permission.

This driver has only been tested against a stand-in of its API. The one of PiShock is used with real hardware.

## OpenShock with this server as its own

A hub with OpenShock can have ConCurrent instead of OpenShock.app as its server. Source: the [firmware](https://github.com/OpenShock/Firmware) 1.6.0 (`6c4e48d`) and its [messages](https://github.com/OpenShock/flatbuffers-schemas). The routes are in the [API](api.md#hub-with-this-server-as-its-own), and how the orders get there in [Architecture](architecture.md#device-sessions-and-pulses).

- It is told over its cable, in one command: `$jsonconfig` with its networks, the name of the server (`backend.domain`) and the token (`backend.authToken`). It saves them and starts again. What is left out goes back to its default, so the pin of the radio (`$rftxpin`), the stop button (`$estop enabled`, `$estop pin`), the name (`$hostname`) and `$keepalive` are asked first and sent back. The networks go in whole too, so they are read first with `$networks`, which prints them with their passwords, and are sent back as the hub said them, with how each one is protected (`authMode`) and its antenna (`bssid`). The page shows their names and nothing else.
- The cable is the only way to change its server. The page that the hub opens on its own network shows the address and does not let anybody change it (`frontend/src/lib/components/sections/BackendSection.svelte`).
- Its own command `domain` also changes the server, but only while the hub is on a network, and it keeps the token that it had for the one before.
- The hub reads its cable every few milliseconds into 256 bytes, so a long line goes in pieces. A line of more than 4096 is thrown away.
- It joins the strongest of its networks that it finds, and when that fails the next one. When it finds none it looks again every 2 minutes. It opens its own network only without a stored network or without a token, not when it is out of reach (`src/captiveportal/Manager.cpp`). In 1.6.0 that network has no password, and whoever is on it can send to the shockers, so ConCurrent does not turn on `alwaysEnabled`.
- It has one server. In OpenShock.app it is offline from then on, and nothing there reaches it. `$factoryreset` takes all of it back, the network too, and then the hub opens its own set-up network again.
- It asks for its server at most every 20 seconds, and waits for 5 minutes after a token that is refused.
- An order has the model, the number, the type, the level and up to 65535 ms. A new one takes the place of the one before for the same shocker, also of one that came over the cable. `Stop` is a real command. The trigger `EmergencyStop` is not used: 1.6.0 ignores it on a hub without a stop button.
- The model `d80` is not in these messages, only in those of the cable.
- Firmware 1.6.0 checks no certificate. The next one has its own list of roots, and ours is one that OpenShock may take out.

## On a USB cable

What a PiShock hub says and takes over USB, with the firmware of PiShock and with OpenShock, and what ConCurrent does with it. The code is `apps/web/src/cable/hub.ts` for a computer and `Hub.kt` for the Android app. Both run the cases in `packages/core/test/cases/hub.json`, so what is learned here goes there too. How the orders get from the server to the hub is in [Architecture](architecture.md#device-sessions-and-pulses) and in the [API](api.md#hub-on-a-usb-cable).

All of this was seen on **one** PiShock Next with one PiShock shocker, in December 2026, except three things that were read in the code of OpenShock: what its versions after 1.6.0 refuse, the other models of shocker, and which commands print secrets. The Lite was not tried.

### With both firmwares

- The port is a serial one at 115200 8N1, with DTR and RTS off. Turn RTS off first: the hub starts again when RTS is on and DTR is not. The chip is `1A86:7523` in the Next and `1A86:55D4` in the Lite, and many other gadgets have the same.
- Each order is a line that ends in `\n`. `rst:0x` in what it prints means that it started again. Letters get lost now and then, so one line is not trusted to arrive whole.
- **What it prints has the names and the passwords of its Wi-Fi in clear, and keys.** Only the fields named here are read, and the rest is dropped where it arrives.
- To tell the firmware, ask `{"cmd":"info"}`. PiShock answers it, and OpenShock refuses it as an unknown command and does nothing else. Only after that refusal, ask `$version`.
- The hub gets one order at a time. No pulse is longer than a second, so a hub that is left alone stops by itself.

| | PiShock (1.0.5) | OpenShock (1.6.0) |
| --- | --- | --- |
| An order | `{"cmd":"operate","value":{"id":…,"op":"vibrate","duration":1000,"intensity":20}}`. `op` is `vibrate`, `beep`, `shock` or `end` | `$rftransmit {"model":"caixianlin","id":12345,"type":"vibrate","intensity":20,"durationMs":1000}`. `type` is `vibrate`, `sound`, `shock` or `stop` |
| The shocker | The number that PiShock gave it. The hub says which ones it has | The number that it learned by radio, 0 to 65535, and its model. The hub does not know which ones there are |
| The hub took it | It prints the order back (`Received JSON: …`), in 20 to 25 ms | `$SYS$\|Success\|Command sent`, in 18 to 29 ms |
| It did not | It says nothing for a second, and counts as gone | `$SYS$\|Error\|…`. The order fails and the hub is still there |
| Shortest pulse | 16 ms, as in its API | 300 ms, because the versions after 1.6.0 refuse less |
| Ready after a start | 42 to 45 s | 2.3 s |
| Without Wi-Fi | Its radio does not come on | It works |

Neither of them says that the shocker heard an order. `Command sent` only means that the hub sent it.

### The firmware of PiShock

- It answers `info` a second after it starts, but its radio comes on only after its Wi-Fi, PiShock and its clock. **An order in between makes it start again,** or runs seconds late. Nothing is sent until it says that its radio is on (`Transmitter loop starting` or `Transmitter task going sleepy sleep`) or answers `info` with `connected`.
- Without Wi-Fi its radio did not come on in 150 s. So without a network the cable only works with OpenShock, or with a PiShock hub that started while it had Wi-Fi. This last one is not tested.
- A hub that stopped answering may have started again, and has to say that its radio is on anew.
- The limits and the pause set on PiShock's own website do not apply here, except the pause of a shocker, which `info` says and ConCurrent keeps to.

### The firmware of OpenShock

- A command that begins with `$` is not echoed. Its answers begin with `$SYS$|`.
- `$rftransmit` always takes its five fields, for a stop too (`"intensity":0,"durationMs":300`). An order replaces the one before for the same shocker and model.
- Its radio does not wait for the network. An order in the first moments is only refused.
- Never send it a bare `jsonconfig`, `rawconfig` or `authtoken`. They print secrets. `networks` prints the Wi-Fi passwords, and only the set-up of [ConCurrent Bridge](#openshock-with-this-server-as-its-own) asks it.

#### Pairing

A shocker learns the number of the first order that it hears while its light blinks fast (hold down its button). It answers that order with **one long beep and does not vibrate**. The next one is the one that is felt. This is why **Pair** sends two vibrations four seconds apart before it asks whether it vibrated.

The number is made up by ConCurrent, and the model is found by trying: the usual one twice, and then the others. So nobody has to know either.

#### PiShock's shocker may not hear it

With OpenShock 1.6.0 as it is published, the shocker of PiShock hardly reacted: its radio pulses are shorter since 1.5.0. With the lengths of 1.4.0, which are also those of PiShock's firmware, it did, and with 50 µs more it reached 3 m with the hub in its case. The numbers are in [OpenShock/Firmware#637](https://github.com/OpenShock/Firmware/issues/637). It is in the firmware, and nothing that ConCurrent sends can change it. The hub of these notes has a build of 1.6.0 with those longer pulses.

Where the hub is matters as well. On some surfaces the shocker stopped hearing it, and lifted from there it worked again.

### On a computer

The page does what the phone does, through Web Serial, which Chrome and Edge have (`apps/web/src/cable/computer.ts`).

- The person picks the port once, because a browser only shows it after a tap. Later the page takes it by itself.
- One tab has the port, with a Web Lock, and the others wait for it to close.
- It goes on in a tab that nobody looks at. There the browser makes timers late, so nothing that a hub waits for depends on one, and every order looks at the clock. The tests do it with a stand-in of the port. It was not tried yet with a real hub.
- Closing the page stops the device first. If that does not arrive, the pulse ends by itself within a second.
- Which key is of which device and shocker is kept in that browser, apart for each account, and the [secrets](architecture.md#connections) are not.
- It needs the server. The panel without internet is only in the [Android app](android.md#offline-panel).
