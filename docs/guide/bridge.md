# ConCurrent Bridge

ConCurrent Bridge connects a hub with OpenShock straight to your ConCurrent server, over Wi-Fi. The hub needs no OpenShock.app and no account there, and no phone or computer has to stay on next to it.

There is nothing to install. The bridge is a part of the server, ours or [your own](deploy.md). You use a cable once, to tell the hub its Wi-Fi network and its server. After that it only needs power.

```mermaid
flowchart LR
  you[You] -- internet --> server[ConCurrent]
  server -- your Wi-Fi --> hub[Hub]
  hub -- radio --> shocker[Shocker]
```

Everything else is as with any other device: the people you invite, their limits, the history and Stop.

## Which way to choose

A hub with OpenShock can be reached in four ways. **Devices**, **Add**, **OpenShock** has them in this order:

| Way | Account | Cable | Good for |
| --- | --- | --- | --- |
| **ConCurrent Bridge** | None | Once, to set it up | A hub that stays plugged in anywhere with Wi-Fi |
| **USB** | None | Always, to an Android phone or a computer that is on | Using it on the go or [without internet](android.md#hub-on-a-usb-cable) |
| **OpenShock.app** | One there | None | A hub that you also use from OpenShock.app |
| **Another server** | One there | None | An OpenShock server that you or someone else runs |

A hub has one server at a time. While it is on the bridge, OpenShock.app shows it as offline. USB works together with any of the others, and one can [take over from the other](android.md#usb-or-wi-fi).

## What you need

- A hub with the firmware of OpenShock. One with the firmware of PiShock is added as **PiShock**.
- A computer with Chrome or Edge and a USB cable that carries data, only to set it up.
- A Wi-Fi network of 2.4 GHz with internet. The hub does not see those of 5 GHz.

A shocker of the kind D80 only works over USB.

## Set it up

1. Plug the hub into the computer. In **Devices**, tap **Add**, then **OpenShock** and **ConCurrent Bridge**, and choose the port of the hub.
2. Type your **Wi-Fi network** and its **Password**, and tap **Connect**. The hub forgets the networks that it had, and whatever is on stops.
3. The hub starts again, which can take up to a minute. Then you can unplug it and give it power anywhere.
4. Tick the devices whose shocker is on it, or give the new one a name.
5. A new shocker is [paired](android.md#hub-on-a-usb-cable) next, now over Wi-Fi.

To add another shocker later, pick **ConCurrent Bridge** again and tap the hub. That needs no cable, and works on a phone too. **Another hub** sets up one more.

## Change the Wi-Fi

Plug the hub into the computer, open the **Connection** of one of its devices and tap **Wi-Fi network**. Do the same after a factory reset or a new firmware: **Another hub** would add a second one, and its devices would stay on the first.

## When the connection is lost

The hub comes back by itself, and looks for the server every 20 seconds. Nothing stays on meanwhile, because each pulse lasts a second at most and holding sends one after the other. If the hub is on USB too and **Switch if it fails** is on, USB goes on with it.

## What ConCurrent knows

- The password of your Wi-Fi goes from the page to the hub over the cable. It never reaches the server.
- The server keeps the name of the hub and the version of its firmware.
- ConCurrent does not update the firmware. The hub stays on the version that it has.
- Firmware 1.6.0 does not check that the server is the real one, whichever server it has. Use a network that you trust.

## Go back to OpenShock.app

1. In ConCurrent, open the **Connection** of each of its devices and **Remove** the **Wi-Fi**. The hub does not notice this by itself and keeps looking for the server.
2. Plug it into the computer, open the [Serial Terminal](https://openshock.app/terminal) of OpenShock.app and send `factoryreset`. The hub forgets all its settings, also its Wi-Fi and its server, and opens its own set-up network again.

## How far it is tested

The bridge is new. It has been tested with a simulated hub, and not with a real one yet. If something fails with yours, tell us in [Issues](https://github.com/SIGTERM-015/ConCurrent/issues).
