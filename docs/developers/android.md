# Android app

ConCurrent ships an Android app (`apps/android`, package `app.concurrent.android`) that wraps the web app in a Trusted Web Activity (TWA) with a Custom Tab fallback and provides a Jetpack Glance home-screen widget for one device.

The app is tied to a single server host chosen at build time (`concurrentHost`, default `concurrent.sigterm.vodka`). Users never type a server address.

The nightly is a second app, `app.concurrent.android.nightly`, with its own name, icon and server (`nightly.concurrent.sigterm.vodka`), so a phone can have both. `-PconcurrentChannel=nightly` builds it from the same code.

The nightly has two icons, and the page chooses with `intent://icon/<dusk|aurora>#Intent;scheme=concurrent;...;end`. `IconActivity` turns on the launcher entry (`activity-alias`) that has it and turns off the other one. Android closes whatever was opened from an entry when it is turned off, so the entries open `EntryActivity`, which starts the app in a task of its own and leaves.

## Home-screen widget

Add the widget from the Android launcher's widget picker (**ConCurrent**). You can add several widgets for the same or different devices, each with its own mode, level and time.

1. Dropping the widget on the home screen opens `https://<host>/?widget=<appWidgetId>&state=<nonce>` in the app's browser session (where you are already signed in).
2. Pick the device, the mode, the level it starts at and the time. The page creates a revocable per-device key (`POST /api/v1/devices/:id/keys`) and returns via `intent://widget#Intent;scheme=concurrent;package=app.concurrent.android;...;end`.
3. The app checks that `S.server` matches the built-in host and `S.state` matches the pending configuration nonce for `S.widget`, encrypts the key with an AES-256-GCM key in Android Keystore (excluded from cloud and device backups), and updates the widget.
4. Long-press a widget to reconfigure it at any time.
5. When a widget is removed or set up again, the app takes its old key back (`DELETE /api/v1/devices/:id/keys/self`), as soon as there is a network. The key of a phone that cannot do it, because the app or its data are gone, ends after 30 days without use. So does the one of a phone that was off for that long: set its widgets up again.
6. The keys of widgets and of the notification are not in **Integrations**. They are of the phone, and each is turned off where it was turned on. Another client can list and revoke them with the [API](api.md).

### What the widget does

- Shows the device name and the last known state (`Idle`, `Running · 20%`, `Busy`, `Offline`). Tapping the state refreshes it; Android also refreshes it after a send and every 15 minutes, the platform minimum.
- The modes this person may use are on the widget, and **−** and **+** move the level in steps of 5, up to their cap. Every mode begins at the level chosen when the widget was set up. None of this sends anything. A low widget hides the modes.
- The big button says what it sends (for example `Shock 30% · 1 s`) and sends it on a single tap and shows `Sent` or the refusal reason. A send is **never retried or queued**: one tap is at most one HTTP request, and a tap made offline fails immediately. Once the widget says that it failed, nothing of it leaves the phone any more: the request goes over HTTP/1.1, and its connection is cut instead of closed.
- The big button is **Stop** from the tap until the answer, for 15 seconds at most, and then for as long as a shot of 3 seconds or more plays. Another tap on its way from a home screen that still shows the last button sends nothing. When the process dies half way, the button sends again once that time is over.
- **Stop** sends `POST /api/v1/devices/:id/stop`, retries transient failures, and shows `Stopped` or `Not confirmed`. A shot that has not left the phone by then never does. One that is on its way may get to the server after the stop, so another stop follows once its answer is there or does not come.
- Each button opens an activity that shows nothing (`WidgetTapActivity`), sends the request and closes within 1.5 seconds, even when the answer takes longer. It is not a broadcast because some phones do not let a broadcast start an app that is not running, and then a tap does nothing.
- A widget made before the level could be changed keeps sending its one shot. Set it up again to get the rest.
- A widget whose saved key cannot be read, or one that only stopped, opens its configuration on the next tap. Android may fail to read its keystore for a moment, so nothing is written over keys that cannot be read, until somebody sets something up again. If the keystore works by then and the keys still cannot be read, they are lost and that set-up begins a new file. The server ends those of widgets and of the notification after 30 days without use, and the one of a USB cable stays until it is taken off in the **Connection** of its device. It was tried with a stand-in of the keystore, and not on a phone that lost its key.
- Tapping the rest of the widget opens ConCurrent.
- The widget is light or dark as the phone is. The theme chosen inside ConCurrent is only for the app.
- A narrow and low one shows the symbol of the mode beside the level, since only the colour would tell a shock from a vibration.
- It is in the language chosen inside ConCurrent, in **Your account**, and until the app knows it, in the one of the phone. The page tells the app when a widget is saved, and on every change if notifications are allowed (the tag `app-language~<es|en>` of a web notification that is never shown). The colours chosen there (`normal`, `cvd` or `achroma`) come the same way, with the tag `app-colours~<colours>`.

Per-device keys (`ck_...`) are allowlisted on the Worker to `GET /api/v1/devices/:id/state`, `POST /api/v1/devices/:id/stop`, `DELETE /api/v1/devices/:id/keys/self`, and (only when created with a `shot`) `POST /api/v1/devices/:id/commands` inside that shot: one of its modes, and no stronger or longer. A key made for the notification may also read the device, pause it and take it off. Every send runs as the creator through `DeviceSession` with their current grant, cap, cooldown, and schedule, and is recorded in `audit_log`. Keys stop working the moment they are revoked or their creator loses access to the device.

## Notification while a device is worn

While its owner says they wear a device, their phone can show a notification that stays: **Pause 10 min** and **Take it off**, and during a pause **+10 min**, **Resume** and **Take it off**. Below the title it says who used the device last, with what mode, how strong and when, for example `Vera · Shock 30% · 21:40`. It is offered on a strip under the header while the device is worn, and the first time **I'm wearing it** is tapped in the app, and it is turned on and off from the light at the top of Control. Only the owner can have it.

1. The app opens the page with `?android=<number of notifications it has>&language=<the one it draws in>&colours=<those it draws with>`. The page asks for the permission, subscribes the browser to Web Push and creates a per-device key with `notice` ([Worker API](api.md)). It hands the key over in the tag of a web notification, which Chrome gives to the app (`WornDelegationService`) instead of showing it. The app encrypts it like the keys of the widgets.
2. When the device changes or somebody uses it, the Worker sends an empty push. Chrome wakes the app, which reads the device and draws its own notification. Neither the app nor Chrome has to be open.
3. A push can be lost, so the app also reads the device every 15 minutes, at the end of each pause, when it opens and when the phone starts.

- The buttons are broadcasts and also work on a locked phone. A tap that does not get through says so.
- From Android 14 the notification can be swiped away. That does not take the device off, and it comes back when the device is paused, resumed or put on again, not with every use. On Android 16 and later it asks to be a Live Update.
- Chrome only hands notifications to an app that opens the address of the site, so the app also declares `/`, and links to the home page open in it.
- It needs the Digital Asset Links below. In a browser that does not delegate notifications it is not shown.

Before the app could show notifications, Chrome asked for the permission itself. Chrome looks at an app once per run, so after an update it may go on like that until it is closed. From then on the permission is the one of the app, and the page asks again whoever had said yes.

A notification with a message, such as somebody else putting their device on, is drawn again by the app with its own icon. The browser cannot read a vector icon from the app and would use its own. Where the browser shows it, `badge` in `sw.js` gives it the icon.

## Hub on a USB cable

A PiShock hub (Next or Lite), with the firmware of PiShock or with OpenShock, can hang from the USB port of its owner's phone. USB is then one of the ways to its devices, next to Wi-Fi, and what goes that way goes through the phone, also with the screen off. A device has it while it is turned on for it on some phone or computer, each with its own key with `cable` ([Worker API](api.md)).

1. When the hub is plugged in, Android offers to open ConCurrent, and saying yes also gives it the permission for the port. The chips of the hub (`1A86:7523` in the Next, `1A86:55D4` in the Lite) are also in many other gadgets, so until it says which firmware it has the app does not call it a hub. After 30 seconds without an answer it closes the port and leaves. Android forgets the permission when the phone starts again, unless the app was chosen for always, and then it asks when the app is opened.
2. The app finds out the firmware by itself, each time that the hub is plugged in, starts again or stops answering. It sends `{"cmd":"info"}`, which PiShock answers and OpenShock refuses as an unknown command (`$SYS$|Error|…`). Only after that refusal it sends `$version`, and the line `Board:` says that it is OpenShock and on which hub. No order goes out before.
3. The first time, the app opens the set-up. With PiShock it is `https://<host>/?cable=<state>&hub=<Next|Lite|Hub>&shockers=<id,id>&phone=<model>`, with the shockers that the hub says. With OpenShock it is `https://<host>/?cable=<state>&hub=<Next|Lite|Hub>&firmware=openshock&phone=<model>`, because the hub does not know its shockers. The page pairs each shocker with a device, creates a key for each and returns via `intent://cable#Intent;scheme=concurrent;...;S.keys=<JSON>;end`. With OpenShock each key also has the `model` of its shocker. Later, the button of the page (`intent://usb`) opens the set-up at any time, and asks for the permission of the port when it is missing. After a yes it opens the set-up without another tap. Whether Android stops the app under that question was not seen on a real phone. Tapping the notification opens it while a shocker of a PiShock hub has no key, or while there is no key at all for a hub with OpenShock. A hub with OpenShock never says that it has another shocker, so its notification always has **Set up**.
4. The app checks `S.server` and `S.state` as for a widget, encrypts the keys in the same way, and asks for the permission to show notifications. Without that permission everything works the same, and no notification is seen. When `S.state` is late or of another set-up, it gives the keys back to the server and opens the set-up again. A new key for a device takes the place of the one that this phone had, which is given back too.
5. With the hub ready, the app opens a WebSocket for each device, `GET /api/v1/devices/:id/cable`. An open socket means that the hub is there. It closes when the hub restarts, does not answer or is unplugged. After a cut it tries again within 10 seconds, and at once when the network comes back.

- The devices of a hub with PiShock are those whose shocker it says that it has. Those of a hub with OpenShock are all whose key has a `model`. A phone keeps both kinds of keys, so a hub can go from one firmware to the other and back.
- The hub gets one order at a time. Only the newest pulse of each shocker waits, a stop goes before all of them, and no pulse is longer than a second. When a socket closes, its shocker is stopped.
- The first message on a socket is the clock of the server. A pulse that took over 1.5 seconds longer to arrive than the quickest message of its socket is dropped, and the server sends it over Wi-Fi instead. After **Stop** it is refused like the others. No pulse is taken before that clock. After an hour without orders the app opens another socket, to compare the clocks again.
- A hub that did not answer in time may still play what it had. When it is back, the shockers that took no stop get one first.
- `CableService` is a foreground service that keeps the processor awake while the hub is plugged in. Without the cable it lets the phone sleep, and ends 10 to 18 minutes later, when Android is awake anyway. USB stays turned on.
- Its notification says `Starting`, `Connected`, `Offline` or `No cable`. **Stop** stops the hub at once and then tells the server, which it tries again as the widget does. Until the server answers, for 5 seconds at most, what still arrives is dropped. When the server never confirms, an output that went over to Wi-Fi may go on, so the notification says `Not confirmed` until another stop is confirmed or the server says that nothing is on, which the app asks every 10 seconds. **Turn off** turns USB off for the devices of that hub, and the server is told as soon as it can be reached.
- What a hub prints has Wi-Fi names, and passwords in clear with PiShock and while a hub with OpenShock gets its [Wi-Fi](#wi-fi-of-a-hub-with-openshock). The app keeps only the type of the hub and, with PiShock, the number and the pause of each shocker. It logs nothing of what the hub says.

What each firmware takes and answers is in [Hubs on a cable](drivers.md). With PiShock's own the hub needs 42 to 45 seconds and its Wi-Fi before its radio is on. The app sends nothing until then, and says `Starting` meanwhile.

### Offline panel

Without internet, and with USB turned on here, the app opens Control by itself (`OfflineActivity`), with either firmware. It is the same web app, copied from `apps/web/dist` into the APK, in a WebView at `https://appassets.androidplatform.net/` that can reach no other address. The rules run in the page, and it gives its orders to the app through `window.concurrentHub`.

- It has a few files, as [on the server](architecture.md#what-the-page-loads-and-new-versions), and all of them are in the APK. There is no service worker and it looks for no new version.
- It opens in the language, the theme and the colours last chosen in the web app, as far as the app knows them.
- While it is open the sockets are closed. When it goes out of sight, everything is stopped.
- What is changed there (worn, paused) is kept on the phone. The server is told only what holds others back: that the device was taken off, or a longer pause than the one it has. Putting it on or ending a pause offline counts on that phone alone, because the server may hear of it much later. It is told as soon as there is a network, with or without the hub, and always before a socket opens.
- When the server answers and nothing was sent for 3 seconds, the app goes back to the web app.
- The page in the APK is as old as the APK. Of `apps/web`, only a change in the rules of the panel (`src/api/offline.ts` and `src/api/hub-device.ts`) or in the [set-up of the Wi-Fi](#wi-fi-of-a-hub-with-openshock) publishes a new one.
- It needs a WebView that can talk to the page (`WEB_MESSAGE_LISTENER` and `DOCUMENT_START_SCRIPT`). With an older one it says so and closes.

### Wi-Fi of a hub with OpenShock

[ConCurrent Bridge](../guide/bridge.md) needs a cable once, to give the hub its networks, this server and its token. Chrome on Android reaches no serial port, and the page of the server never gets a password, so the page that does it is the one in the APK (`WifiActivity`, and `screens/HubInApp.tsx` in the web app). It is the same WebView without a network as the offline panel, both on `PageActivity`.

1. The app opens the web app with `word=<nonce>`, another one at each launch and at each set-up of USB, and the page keeps it for that tab. Without it the page knows that it is not in the app, or in one that cannot do this yet, and sends people to a newer app or to a computer.
2. The page makes the token of the hub and opens `intent://wifi#Intent;scheme=concurrent;S.word=…;S.server=…;S.hub=…;S.secret=…;S.to=…;end`, with its language, theme and colours. `S.to` is where the web app goes on afterwards.
3. The app checks the word and that `S.server` is the built-in host. Any app and any page can open that address, and one that chose the token would have the hub in its own account. When the word is not the last one, the web app opens again with a good one and nothing else happens.
4. `CableService` lends the port to the page, `window.concurrentCable`: `{"write"}` and `{"data"}` carry its bytes, one letter for each. For the relay the hub is gone meanwhile. What was on is stopped first, the sockets close and the server goes by Wi-Fi. When the page gives the port back, the app asks the hub again who it is.
5. The page asks the hub for what it has, shows the names of its networks and writes the new ones. When the hub took them, it says `{"saved":true}`, and leaving opens the web app with `hub=<id>` and `here=<devices with USB on this phone>`, where it waits for the hub to come. Leaving before that goes back to the page that was there, and the hub stays as it was.

- The passwords go from the page to the hub and nowhere else. The app passes on the bytes without reading them, and drops what the page writes to its console, because an error may quote them.
- Plugging a hub in opens the set-up of USB by itself. While the web app is on the step that asks for the hub, that page goes back to the step instead: the page writes down where it is, and the app gives the set-up of USB a word too.
- With a token that never got to the hub nothing changes on the server either: the one that the hub had goes on until the hub comes with the new one ([Architecture](architecture.md)).
- It was tried whole on an emulated phone with a simulated hub: with the hub plugged in before and after the page opens, and leaving without giving it anything. It was not tried with a real hub on a real phone.

## Updates

The web app is always the one on the server, but the APK is installed by hand. The app opens the page with its version and `revision`, the number of commits that changed the app when it was built (`APP_PATHS` in `scripts/release.mjs`). The page reads the latest releases from the GitHub API, where the APK carries the label `Android app, revision <n>`, and offers a download when there is a higher one: on a strip under the header, until **Later**, and in **Your account**. Each app is only told of releases of its own channel, and an app you build yourself is told of none.

## Build and sign

To build it, see [An Android app of your own](../guide/deploy.md#an-android-app-of-your-own). `./gradlew testDebugUnitTest lintDebug assembleDebug` runs the checks, after `pnpm build`.

The `release` workflow builds and attaches `concurrent-<version>.apk` when the app changed since the last release of the channel (included in `SHA256SUMS` and the provenance attestation) when all four repository secrets are set:

- `ANDROID_KEYSTORE_BASE64`: `base64 -w0 concurrent-release.jks`
- `ANDROID_KEYSTORE_PASSWORD`: keystore password
- `ANDROID_KEY_ALIAS`: key alias
- `ANDROID_KEY_PASSWORD`: key password

When any of the four secrets is missing, the workflow skips the APK with a notice and still publishes the Worker tarball.
