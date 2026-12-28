---
title: Android app and phone buttons
description: Install the Android app, add home-screen widgets, use the worn notification, control a hub over a USB cable, update the app, and make an iPhone button with Shortcuts.
---

ConCurrent works as an installable web app in any modern browser, in English and Spanish. On Android there is also a native app with home-screen widgets and a persistent notification while you wear a device.

## Install on Android

1. Open [GitHub Releases](https://github.com/SIGTERM-015/ConCurrent/releases). A release includes an APK (`concurrent-<version>.apk`) only when the Android app changed; other releases link to the latest release that has one.
2. Download the APK on your phone (Android 8.0 or newer) and open it to install. Allow installation from your browser or file manager if Android asks.
3. Open **ConCurrent** and sign in. Personal and public links (`https://concurrent.sigterm.vodka/g/...`) open directly in the app.

## Two channels

There are two separate Android apps, and you can install both side by side:

- **ConCurrent** (`app.concurrent.android`), connected to `concurrent.sigterm.vodka` (stable).
- **ConCurrent Nightly** (`app.concurrent.android.nightly`), connected to `nightly.concurrent.sigterm.vodka` (nightly), with its own icon and a dusk sky in the header.

Each channel has its own server, accounts and devices.

## Home-screen widgets

![The Android widget in the light theme](../../assets/widget-day.webp)

![The Android widget in the dark theme](../../assets/widget-night.webp)

Add a widget from your launcher's widget picker under **ConCurrent**. You can place several widgets for the same device or different devices.

1. Dropping the widget on your home screen opens the setup page inside ConCurrent.
2. Pick the **Device**, **Mode**, starting **Level** and **Lasts** (duration), then tap **Save widget**. If you may use **Shock**, you can also have it [vibrate before a shock](../using/control/#vibrate-before-a-shock).
3. Long-press the widget later to change its setup.

On the home screen:

- Tap a mode button on the widget to switch modes (if your permission allows more than one). A short widget hides the mode row.
- Tap **−** and **+** to move the level in steps of 5, up to your limit. Changing the mode or level sends nothing.
- Tap the main button (such as `Shock 30% · 1 s`) to send once. One tap is one request, with no retries and no offline queue.
- During a shot of 3 seconds or more, the main button turns into **Stop**.
- Tap the status line (`Idle`, `Running · 20%`, `Busy`, `Offline`) to refresh it. Tap anywhere else on the widget to open ConCurrent.
- The widget follows your phone's light or dark theme and the **Language** chosen in **Your account**.

Every widget uses its own revocable per-device key (`ck_...`) encrypted in Android Keystore, enforced by your current [grant](../concepts/#one-check-for-every-command) on the Worker.

## Notification while wearing a device

If you own the device, the Android app can keep a notification on your phone while the device is **Worn** so you can pause or take it off without opening the app (including from the lock screen):

- It says who used the device last, with the mode, the intensity and the time, such as `Vera · Shock 30% · 21:40`. After many uses in a row it can take up to ten seconds to catch up.
- Tap **Pause 10 min** or **Take it off** directly on the notification.
- During a pause, the buttons change to **+10 min**, **Resume** and **Take it off**.
- The app offers to turn it on via a strip under the header while worn and the first time you tap **I'm wearing it**. You can turn it on or off any time by tapping the **Worn** light on **Control** and choosing **Notification on this phone** or **Remove the notification**.

## Hub on a USB cable

If you own a PiShock hub, you can plug it into your Android phone with a USB cable. Everything ConCurrent sends to that hub then goes through your phone, also with the screen off, and nothing goes through PiShock.

1. Plug the hub into the phone and allow ConCurrent to use it. You may need a USB-C adapter.
2. ConCurrent opens by itself. Check that each shocker is paired with the right device, and tap **Turn cable mode on**. To pair another shocker later, tap the notification.

The people you share the device with keep using ConCurrent as before. Your phone receives what they send from the server and passes it to the hub, inside the same limits.

- The notification has a button to stop the device and another to turn cable mode off. You can also turn it off from any browser, in **Devices**.
- Cable mode stays on when you unplug the hub or the phone loses its connection. Until the phone is back nobody can send anything, and ConCurrent does not go back to PiShock by itself.
- A share you made on PiShock's own website does not go through ConCurrent. It can still reach the hub while the hub has Wi-Fi, so pause or remove it there.
- The limits you set on PiShock's own website do not apply over the cable. The ones in ConCurrent do.

### Without internet

On the phone that has the hub, the app opens **Control** in **Offline mode** when there is no connection. If the connection is lost while you are using it, tap **Offline mode**. It has the same modes, rhythms and games, except for the heart-rate band. Only you can use the device meanwhile, and what you send is not added to its history. If you take the device off or pause it there, the others find it like that when the connection is back. If you put it on there, put it on again in ConCurrent afterwards.

## Updates

The web screens update automatically with the server, while the Android APK updates by hand. When a newer APK is published for your channel, ConCurrent shows a strip under the header with **Download** and **Later**. You can also open **Your account** and tap **Update the app** to download the APK from GitHub and install it over the existing app.

For building with your own server host, signing and Digital Asset Links (`ANDROID_CERT_SHA256`), see [`docs/android.md`](https://github.com/SIGTERM-015/ConCurrent/blob/main/docs/android.md) in the repository.

## iPhone button

There is no native iOS app. A button made with Apple's **Shortcuts** app works from the home screen, the Shortcuts widget, the Action button, Apple Watch and Siri:

1. In ConCurrent on your iPhone, open **Your account** and tap **iPhone button**.
2. Pick the **Device**, **Mode**, **Level** and **Lasts** and tap **Create button**, or tap **Create a stop button**. You get an address such as `https://<host>/b/ck_...`, shown once. Tap **Copy the address**.
3. Open **Shortcuts**, create a shortcut with the **Get Contents of URL** action and paste the address.
4. Tap **Show More** and change the method from GET to **POST**. GET returns `405`, so link previews never trigger it.
5. In the shortcut details, tap **Add to Home Screen**.

Anyone with that address can trigger that one button within your current permission. To revoke a button, open **Access**, **Advanced** and tap **Remove** next to it under **Buttons and widgets**. Android widgets and the notification of a phone are in the same list, and a widget you take off the home screen leaves it by itself. The owner of a device sees everybody's.
