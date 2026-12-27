---
title: Android app, widgets and iPhone button
description: Installable Android app with a home-screen widget, and a one-tap button for iPhone through Shortcuts.
---

ConCurrent's web client is a responsive progressive web app (PWA), in Spanish and English, served directly by the Worker, and **Android** ships as a signed native APK (`app.concurrent.android`) on GitHub Releases, whenever the app changes. ConCurrent tells you inside the app when there is a newer one.

## Android app and widget

- **Full-screen Trusted Web Activity** tied at build time to `concurrent.sigterm.vodka` (configurable via `-PconcurrentHost=...`), with Custom Tab fallback and verified guest links (`/g/...`).
- **Jetpack Glance home-screen widget** added from the Android launcher's widget picker. Configuring a widget opens the app's browser session to pick a device, a mode, a starting level and a time, then stores a revocable per-device key (`ck_...`) encrypted in Android Keystore.
- **Send from the home screen:** switch the mode, move the level with **−** and **+**, and send with one tap. One tap is one request, with no retry and no offline queueing. During a long shot the button becomes **Stop**. Everything is enforced by the creator's current [grant](../concepts/#one-check-for-every-command) on the Worker.
- **A notification while you wear it:** pause for ten minutes, add ten more, resume or take it off without opening the app. It is offered the first time you tap **I'm wearing it**.

See `docs/android.md` in the repository for installation, custom host builds, signing, and Digital Asset Links (`ANDROID_CERT_SHA256`).

## iPhone button

There is no native iOS app. A button made with Apple's **Shortcuts** app does the same as the Android one, and also works from the Shortcuts widget, the Action button, Apple Watch and Siri.

1. In ConCurrent on your iPhone, open your account and tap **iPhone button**. Choose the device, mode, level and time, or a button that only stops. You get an address such as `https://<host>/b/ck_...`, shown once.
2. In Shortcuts, create a shortcut with the action **Get Contents of URL** and paste the address.
3. Tap **Show More** and change the method from GET to **POST**. A GET does nothing, so that link previews never press the button.
4. In the shortcut's details, tap **Add to Home Screen**.

The address holds a per-device key: whoever has it can press that one button, within your current grant. Remove it on the same page, under **Buttons and widgets you made**. Any program that can send a POST can use it too.
