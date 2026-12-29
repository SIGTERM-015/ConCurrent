# Adding a device

## Sign in

Open [concurrent.sigterm.vodka](https://concurrent.sigterm.vodka) (or install the [Android app](android.md)) and sign in. On our servers that is with **Discord** or **email**. If you deploy your own server, you choose the sign-in methods in Clerk.

You do not need a device of your own to use ConCurrent:

- If someone sent you a link, open it. For a personal link, sign in with your account and the device appears in your list. For a public link, you get straight to **Control** with no account.
- If someone sent you a 12-character code (such as `K7QF-2M0P-91BC`), tap **I have an invitation code** on the welcome screen, enter it and tap **Use code**. Once signed in, it is in **Devices**, **Add**, **Invitation**.
- To try every screen without an account or a device, tap **Try it without an account** (or open `/?demo`).

## Add a device

Open **Devices** and tap **Add**. If you have none yet, **Add a device** is on the first screen.

![The kinds of device to add](../images/add.webp)

- **PiShock** and **OpenShock** are the brand of the firmware in your hub. PiShock needs V3 firmware.
- **Band** is a Bluetooth heart-rate band, in browsers that support it. See [Sports bands](control.md#sports-bands).
- **Invitation** is for a code that someone sent you.

Then choose how to reach the hub. You can add the other way later.

### Over Wi-Fi

This is through an account. A hub with OpenShock needs none with [ConCurrent Bridge](#concurrent-bridge).

1. **Where it is.** PiShock has **Wi-Fi**. For OpenShock, pick **OpenShock.app**, or **Another server** if you or someone else runs one. That server needs a public address with `https`.
2. **Your account.** For PiShock, your **Username** and **API key**. For OpenShock, an **API token** with the `shockers.use` permission. They are stored encrypted and never shown again. An account that you already connected is there to pick, and **Another account** adds a new one.
3. **Shocker.** Pick it from the list, with yours and the ones shared with you. If it is not there, tap **I have a share code** (PiShock) or **I have its ID** (OpenShock). A PiShock share code must allow vibration, because stopping needs it.
4. **Name.** The people you invite will see it.

### ConCurrent Bridge

A hub with OpenShock can have ConCurrent as its server. Its shockers then work over Wi-Fi without OpenShock.app. It needs a cable once, and a computer with Chrome or Edge.

1. Plug the hub into the computer, pick **OpenShock** and then **ConCurrent Bridge**, and choose the port of the hub.
2. Type your **Wi-Fi network** and its **Password**, and tap **Connect**. The hub only has 2.4 GHz. It forgets the networks that it had. The password goes to the hub over the cable and nowhere else.
3. The hub starts again, which can take up to a minute. Then you can unplug it.
4. Tick the devices whose shocker is on it, or give the new one a name.
5. A new shocker is [paired](android.md#hub-on-a-usb-cable) next, now over Wi-Fi.

To add another shocker later, pick **ConCurrent Bridge** again and tap the hub. That needs no cable, and works on a phone too. **Another hub** sets up one more. A D80 only works over USB.

To change the network, plug the hub in, open the **Connection** of one of its devices and tap **Wi-Fi network**.

A hub has one server at a time, so in OpenShock.app it shows as offline. To go back, plug it in, open the Serial Terminal of OpenShock.app and send `factoryreset`. It takes away the Wi-Fi of the hub, which opens its own set-up network again. Then remove the **Wi-Fi** in the **Connection** of its devices.

### Over USB

Plug the hub into your Android phone or your computer. This needs no PiShock or OpenShock account. The steps are in [Hub on a USB cable](android.md#hub-on-a-usb-cable).

If the hub is one that you already have over Wi-Fi, ConCurrent puts both together in the same device, by the number of the shocker. When it cannot be sure it asks you.

## One device

Tap a device in **Devices** to see:

![The screen of one device](../images/device.webp)

- The pencil next to the name changes it.
- **People.** Who can use it. It opens [Access](sharing.md).
- **Vibrate before Shock.** Whether everyone else needs a [vibration before a shock](sharing.md#vibrate-before-a-shock) here. It is as on all your devices, under the list of **Devices**, until you choose something else.
- **Connection.** The ways to reach it. **Remove** ends one, and **Add** adds the one that is missing. With both, **Preferred** and **Switch if it fails** choose [which one is used](android.md#usb-or-wi-fi). A device that loses its last way moves to the built-in simulator, and keeps every permission.
- **Delete.** Stops the device and removes it for you and for everyone you invited.

### Change the firmware of a hub

If a hub went from PiShock to OpenShock, or the other way round, plug it in over USB and tap the device it was. It stays the same device, with its people and its history. An account of the brand it had is disconnected from it.

### Remove an account

An account that no device uses can be deleted in the step where you pick one, with **Remove**. If a device uses it, first remove the **Wi-Fi** in its **Connection**. A hub on **ConCurrent Bridge** is removed in the same way.

## Delete your account

Open **Your account**, then **Profile**, tap **Delete account** and confirm with **Delete**. Your devices, links, keys and history are deleted, everyone you invited loses access, and you lose access to what others shared with you. You may be asked for a code sent to your email first. It cannot be undone.
