# Android app and home-screen widget

ConCurrent ships an Android app (`apps/android`, package `app.concurrent.android`) that wraps the web app in a Trusted Web Activity (TWA) with a Custom Tab fallback and provides a Jetpack Glance home-screen widget for one device.

The app is tied to a single server host chosen at build time (`concurrentHost`, default `concurrent.sigterm.vodka`). Users never type a server address.

The nightly is a second app, `app.concurrent.android.nightly`, with its own name, icon and server (`nightly.concurrent.sigterm.vodka`), so a phone can have both. `-PconcurrentChannel=nightly` builds it from the same code.

The nightly has two icons, and the page chooses with `intent://icon/<dusk|aurora>#Intent;scheme=concurrent;...;end`. `IconActivity` turns on the launcher entry (`activity-alias`) that has it and turns off the other one. Android closes whatever was opened from an entry when it is turned off, so the entries open `EntryActivity`, which starts the app in a task of its own and leaves.

## Install from GitHub Releases

1. A release has an APK only when the app changed. The notes of the others link to the one that has it. Download `concurrent-<version>.apk` and `SHA256SUMS` from the [GitHub Releases](https://github.com/SIGTERM-015/ConCurrent/releases) page.
2. Verify the checksum:

   ```sh
   sha256sum -c --ignore-missing SHA256SUMS
   ```

3. Open the APK on your Android device (Android 8.0 / API 26 or newer) and allow installation from your browser or file manager.
4. Launch **ConCurrent** and sign in inside the Trusted Web Activity. Our servers offer **Discord** and **email**; self-hosted servers offer whatever sign-in methods the deployer enables in Clerk. Verified guest links (`https://<host>/g/...`) open straight in the app.

## Home-screen widget

Add the widget from the Android launcher's widget picker (**ConCurrent**). You can add several widgets for the same or different devices, each with its own mode, level and time.

1. Dropping the widget on the home screen opens `https://<host>/?widget=<appWidgetId>&state=<nonce>` in the app's browser session (where you are already signed in).
2. Pick the device, the mode, the level it starts at and the time. The page creates a revocable per-device key (`POST /api/v1/devices/:id/keys`) and returns via `intent://widget#Intent;scheme=concurrent;package=app.concurrent.android;...;end`.
3. The app checks that `S.server` matches the built-in host and `S.state` matches the pending configuration nonce for `S.widget`, encrypts the key with an AES-256-GCM key in Android Keystore (excluded from cloud and device backups), and updates the widget.
4. Long-press a widget to reconfigure it at any time.
5. When a widget is removed or set up again, the app takes its old key back (`DELETE /api/v1/devices/:id/keys/self`), as soon as there is a network.

### What the widget does

- Shows the device name and the last known state (`Idle`, `Running · 20%`, `Busy`, `Offline`). Tapping the state refreshes it; Android also refreshes it after a send and every 15 minutes, the platform minimum.
- The modes this person may use are on the widget, and **−** and **+** move the level in steps of 5, up to their cap. Every mode begins at the level chosen when the widget was set up. None of this sends anything. A low widget hides the modes.
- The big button says what it sends (for example `Shock 30% · 1 s`) and sends it on a single tap and shows `Sent` or the refusal reason. A send is **never retried or queued**: one tap is at most one HTTP request, and a tap made offline fails immediately.
- During a shot of 3 seconds or more the big button becomes **Stop**. It sends `POST /api/v1/devices/:id/stop`, retries transient failures, and shows `Stopped` or `Not confirmed`.
- Each button opens an activity that shows nothing (`WidgetTapActivity`), sends the request and closes within 1.5 seconds, even when the answer takes longer. It is not a broadcast because some phones do not let a broadcast start an app that is not running, and then a tap does nothing.
- A widget made before the level could be changed keeps sending its one shot. Set it up again to get the rest.
- A widget whose saved key cannot be read, or one that only stopped, opens its configuration on the next tap.
- Tapping the rest of the widget opens ConCurrent.
- The widget is light or dark as the phone is. The theme chosen inside ConCurrent is only for the app.
- It is in the language chosen inside ConCurrent, in **Your account**, and until the app knows it, in the one of the phone. The page tells the app when a widget is saved, and on every change if notifications are allowed (the tag `app-language~<es|en>` of a web notification that is never shown).

Per-device keys (`ck_...`) are allowlisted on the Worker to `GET /api/v1/devices/:id/state`, `POST /api/v1/devices/:id/stop`, `DELETE /api/v1/devices/:id/keys/self`, and (only when created with a `shot`) `POST /api/v1/devices/:id/commands` inside that shot: one of its modes, and no stronger or longer. A key made for the notification may also read the device, pause it and take it off. Every send runs as the creator through `DeviceSession` with their current grant, cap, cooldown, and schedule, and is recorded in `audit_log`. Keys stop working the moment they are revoked or their creator loses access to the device.

## Notification while a device is worn

While its owner says they wear a device, their phone can show a notification that stays: **Pause 10 min** and **Take it off**, and during a pause **+10 min**, **Resume** and **Take it off**. Below the title it says who used the device last, with what mode, how strong and when, for example `Vera · Shock 30% · 21:40`. It is offered on a strip under the header while the device is worn, and the first time **I'm wearing it** is tapped in the app, and it is turned on and off from the light at the top of Control. Only the owner can have it.

1. The app opens the page with `?android=<number of notifications it has>&language=<the one it draws in>`. The page asks for the permission, subscribes the browser to Web Push and creates a per-device key with `notice` ([Worker API](api.md)). It hands the key over in the tag of a web notification, which Chrome gives to the app (`WornDelegationService`) instead of showing it. The app encrypts it like the keys of the widgets.
2. When the device changes or somebody uses it, the Worker sends an empty push. Chrome wakes the app, which reads the device and draws its own notification. Neither the app nor Chrome has to be open.
3. A push can be lost, so the app also reads the device every 15 minutes, at the end of a pause, when it opens and when the phone starts.

- The buttons are broadcasts and also work on a locked phone. A tap that does not get through says so.
- From Android 14 the notification can be swiped away. That does not take the device off, and it comes back when the device is paused, resumed or put on again, not with every use. On Android 16 and later it asks to be a Live Update.
- Chrome only hands notifications to an app that opens the address of the site, so the app also declares `/`, and links to the home page open in it.
- It needs the Digital Asset Links below. In a browser that does not delegate notifications it is not shown.

Before the app could show notifications, Chrome asked for the permission itself. Chrome looks at an app once per run, so after an update it may go on like that until it is closed. From then on the permission is the one of the app, and the page asks again whoever had said yes.

A notification with a message, such as somebody else putting their device on, is drawn again by the app with its own icon. The browser cannot read a vector icon from the app and would use its own. Where the browser shows it, `badge` in `sw.js` gives it the icon.

## Hub on a USB cable

A PiShock hub (Next or Lite) can hang from the USB port of its owner's phone. While **cable mode** is on for a device, everything ConCurrent sends to it goes through that phone, also with the screen off, and nothing goes through PiShock. It is on while the device has a key with `cable` ([Worker API](api.md)).

1. When the hub is plugged in, Android offers to open ConCurrent, and saying yes also gives it the permission for the port. The chips of the hub (`1A86:7523` in the Next, `1A86:55D4` in the Lite) are also in many other gadgets, so until it answers `info` the app does not call it a hub. After 30 seconds without an answer it closes the port and leaves. Android forgets the permission when the phone starts again, unless the app was chosen for always, and then it asks when the app is opened.
2. The first time, the app opens `https://<host>/?cable=<state>&hub=<Next|Lite|Hub>&shockers=<id,id>&phone=<model>`. The page pairs each shocker with a device, creates a key for each and returns via `intent://cable#Intent;scheme=concurrent;...;S.keys=<JSON>;end`. Later, tapping the notification opens it while a shocker of the hub has no key.
3. The app checks `S.server` and `S.state` as for a widget, encrypts the keys in the same way, and asks for the permission to show notifications. When `S.state` is late or of another set-up, it gives the keys back to the server and opens the set-up again. Without it everything works the same, and no notification is seen.
4. A hub answers `info` a second after it starts, but its radio comes on only after its Wi-Fi, PiShock and its clock, some 45 seconds later. An order in between makes it start again, or runs late. The app sends nothing until the hub says that its radio is on (`Transmitter loop starting` or `Transmitter task going sleepy sleep`) or answers `info` with `connected`.
5. With the hub ready, the app opens a WebSocket for each device, `GET /api/v1/devices/:id/cable`. An open socket means that the hub is there. It closes when the hub restarts, does not answer or is unplugged. After a cut it tries again within 10 seconds, and at once when the network comes back.

- The hub gets one order at a time. Only the newest pulse of each shocker waits, a stop goes before all of them, and no pulse is longer than a second. When a socket closes, its shocker is stopped.
- The first message on a socket is the clock of the server. A pulse that took over 1.5 seconds longer to arrive than the quickest message of its socket is dropped, and no pulse is taken before that clock. After an hour without orders the app opens another socket, to compare the clocks again.
- A hub that did not answer in time may still play what it had. When it is back, the shockers that took no stop get one first.
- `CableService` is a foreground service that keeps the processor awake while the hub is plugged in. Without the cable it lets the phone sleep, and ends 10 to 18 minutes later, when Android is awake anyway. The mode stays on.
- Its notification says `Starting`, `Connected`, `Offline` or `No cable`. **Stop** stops the hub at once and then tells the server. Until the server answers, for 5 seconds at most, what still arrives is dropped. **Turn off** ends the mode for the devices of that hub, and the server is told as soon as it can be reached.
- The answer of the hub to `info` has Wi-Fi passwords in clear. The app keeps only the type of the hub, and the number and the pause of each shocker, and logs nothing of what the hub says.

### Offline panel

Without internet, and in cable mode, the app opens Control by itself (`OfflineActivity`). It is the same web app, copied from `apps/web/dist` into the APK, in a WebView at `https://appassets.androidplatform.net/` that can reach no other address. The rules run in the page, and it gives its orders to the app through `window.concurrentHub`.

- While it is open the sockets are closed. When it goes out of sight, everything is stopped.
- What is changed there (worn, paused) is kept on the phone. The server is told only what holds others back: that the device was taken off, or a longer pause than the one it has. Putting it on or ending a pause offline counts on that phone alone, because the server may hear of it much later. It is told as soon as there is a network, with or without the hub, and always before a socket opens.
- When the server answers and nothing was sent for 3 seconds, the app goes back to the web app.
- The page in the APK is as old as the APK. A change in `apps/web` alone does not publish a new one.
- It needs a WebView that can talk to the page (`WEB_MESSAGE_LISTENER` and `DOCUMENT_START_SCRIPT`). With an older one it says so and closes.

## Updates

The web app is always the one on the server, but the APK is installed by hand. The app opens the page with its version and `revision`, the number of commits that changed `apps/android` when it was built. The page reads the latest releases from the GitHub API, where the APK carries the label `Android app, revision <n>`, and offers a download when there is a higher one: on a strip under the header, until **Later**, and in **Your account**. Each app is only told of releases of its own channel, and an app you build yourself is told of none.

## Build with your own server host

Requires JDK 17 and an Android SDK with API 36 (`ANDROID_HOME`). The app carries the web app, so build that first.

```sh
pnpm install && pnpm build
cd apps/android
./gradlew assembleRelease \
  -PconcurrentHost=concurrent.example.com \
  -PconcurrentVersionName=0.1.0 \
  -PconcurrentVersionCode=1 \
  -PandroidKeystoreFile=/path/to/release.jks \
  -PandroidKeystorePassword=... \
  -PandroidKeyAlias=concurrent \
  -PandroidKeyPassword=...
```

The signed APK is written to `apps/android/app/build/outputs/apk/release/app-release.apk`.

## Signing and Digital Asset Links

Create a release keystore once and store it safely (never commit it to git):

```sh
keytool -genkeypair -v -keystore concurrent-release.jks -storetype PKCS12 \
  -keyalg RSA -keysize 2048 -validity 10000 -alias concurrent
```

Extract its SHA-256 certificate fingerprint:

```sh
keytool -list -v -keystore concurrent-release.jks -alias concurrent | grep SHA256:
```

Set `ANDROID_CERT_SHA256` on the Worker (comma-separated if you rotate keys) so the Worker serves `GET /.well-known/assetlinks.json` for both apps. Without it, `/.well-known/assetlinks.json` returns `404` and Chrome displays a URL bar instead of full-screen TWA mode.

### GitHub Release signing secrets

The `release` workflow builds and attaches `concurrent-<version>.apk` when `apps/android` changed since the last release of the channel (included in `SHA256SUMS` and the provenance attestation) when all four repository secrets are set:

- `ANDROID_KEYSTORE_BASE64`: `base64 -w0 concurrent-release.jks`
- `ANDROID_KEYSTORE_PASSWORD`: keystore password
- `ANDROID_KEY_ALIAS`: key alias
- `ANDROID_KEY_PASSWORD`: key password

When any of the four secrets is missing, the workflow skips the APK with a notice and still publishes the Worker tarball.
