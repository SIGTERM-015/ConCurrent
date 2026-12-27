---
title: Adding a device
description: Sign in, add a PiShock or OpenShock device, or try the app without hardware.
---

## Sign in

Open [concurrent.sigterm.vodka](https://concurrent.sigterm.vodka) (or install the [Android app](../../android-widgets/)) and sign in. On our servers that is with **Discord** or **email**. If you deploy your own server, you choose the sign-in methods in Clerk.

You do not need a device of your own to use ConCurrent:

- If someone sent you a link, open it. For a personal link, sign in with your account and the device appears in your list. For a public link, you get straight to **Control** with no account.
- If someone sent you a 12-character code (such as `K7QF-2M0P-91BC`), tap **I have an invitation code** on the welcome screen, enter it and tap **Use code**. Once signed in, you can also enter a code in **Devices** under **Use an invitation**.
- To try every screen without an account or a device, tap **Try it without an account** (or open `/?demo`).

## Add a device

If you have no devices yet, tap **Add a device**. Later you can add more from **Devices**.

![The new device screen asking for a name](/ConCurrent/images/setup-name.webp)

1. **Name the device.** Enter a name in **Device name** and tap **Next**. The people you invite will see this name.
2. **Pick the brand.** Choose **PiShock** or **OpenShock**.
   - **PiShock** requires a hub with V3 firmware.
   - **OpenShock** support is **experimental** and has only been tested against a stand-in of its API.
   - Tap **Do it later** at any step if you want to keep the device on the built-in simulator for now.
3. **Connect your account.**
   - For **PiShock**, enter your **Username** and **API key**, then tap **Connect**.
   - For **OpenShock**, paste an **API token** with the `shockers.use` permission, then tap **Connect**.
   - Credentials are stored encrypted and are never shown again. If you already connected an account for that brand, you can reuse it under **Already connected** or pick **Another account**.
4. **Pick the device.** Choose a shocker from the list of devices in that account (both **Yours** and **Shared with you** appear).
   - If the device is not in the list, tap **I have a share code** (PiShock) or **I have its ID** (OpenShock), enter the code or UUID and tap **Use this one**.
   - On PiShock, a share code must allow vibration because stopping needs it.

You land on **Control** with the device ready.

## Manage devices and accounts

Open **Devices** to see your own devices, devices shared with you and your **Connected accounts**.

Tap a device you own to open its menu:

- **Switch device** (or **Connect** if it is on the simulator) links it to another shocker without changing any permissions you gave.
- **Disconnect** stops active output, keeps every permission and moves the device back to the built-in simulator until you connect it again.
- **Delete** stops active output and removes the device for you and for everyone you invited.

Under **Connected accounts**, tap **Remove** next to an account to delete its saved credentials. Any device linked through it is stopped and moved to the simulator.

## Delete your account

Open **Your account**, tap **Delete account** and confirm with **Delete**. Your devices, links, keys and history are deleted, everyone you invited loses access, and you lose access to what others shared with you. You may be asked for a code sent to your email first. It cannot be undone.
