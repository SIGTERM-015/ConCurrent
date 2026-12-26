---
title: Android app and home-screen widgets
description: Installable Android app (Trusted Web Activity) and Jetpack Glance home-screen widget.
status: partial
---

ConCurrent's web client is a responsive Spanish progressive web app (PWA) served directly by the Worker, and **Android** ships as a native APK (`app.concurrent.android`) on every signed GitHub Release.

## Android app and widget

- **Full-screen Trusted Web Activity** tied at build time to `concurrent.sigterm.vodka` (configurable via `-PconcurrentHost=...`), with Custom Tab fallback and verified guest links (`/g/...`).
- **Jetpack Glance home-screen widget** added from the Android launcher's widget picker. Configuring a widget opens the app's browser session to pick a device and optional fixed one-shot (`mode`, `intensity`, `durationMs`), then stores a revocable per-device key (`ck_...`) encrypted in Android Keystore.
- **Direct stop and one-shot send:** **Parar** retries transient failures; an optional fixed-shot button sends one request per tap with no retry and no offline queueing, enforced by the creator's current [grant](../concepts/#one-check-for-every-command) on the Worker.

See `docs/android.md` in the repository for installation, custom host builds, signing, and Digital Asset Links (`ANDROID_CERT_SHA256`).

## iOS widgets (planned)

Native home-screen widgets for **iOS** are still planned.
