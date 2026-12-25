---
title: Web app and home-screen widgets
description: Installable PWA web client and planned home-screen widgets for Android and iOS.
status: partial
---

ConCurrent's web client is a responsive Spanish progressive web app (PWA) served directly by the Worker. You can install it to your home screen from a mobile browser.

## Home-screen widgets (planned)

Native home-screen widgets for **Android** and **iOS** are still planned; neither platform has an installable widget today.

By design, a home-screen widget will open the remote control screen (or show status) rather than sending intensity directly from the home screen, avoiding accidental activation from a pocket tap. Any command sent after opening the app goes through the same [grant check](../concepts/#one-check-for-every-command).
