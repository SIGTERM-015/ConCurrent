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

## Updates

The web app is always the one on the server, but the APK is installed by hand. The app opens the page with its version and `revision`, the number of commits that changed `apps/android` when it was built. The page reads the latest releases from the GitHub API, where the APK carries the label `Android app, revision <n>`, and offers a download when there is a higher one: on a strip under the header, until **Later**, and in **Your account**. Each app is only told of releases of its own channel, and an app you build yourself is told of none.

## Build with your own server host

Requires JDK 17 and an Android SDK with API 36 (`ANDROID_HOME`).

```sh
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
