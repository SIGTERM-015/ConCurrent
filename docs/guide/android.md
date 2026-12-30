# Android app and phone buttons

ConCurrent works as an installable web app in any modern browser, in English and Spanish. On Android there is also a native app with home-screen widgets and a persistent notification while you wear a device.

## Install on Android

1. Open [GitHub Releases](https://github.com/SIGTERM-015/ConCurrent/releases). A release includes an APK (`concurrent-<version>.apk`) only when the Android app changed; other releases link to the latest release that has one.
2. Download the APK on your phone (Android 8.0 or newer) and open it to install. Allow installation from your browser or file manager if Android asks.
3. Open **ConCurrent** and sign in. Personal and public links of its server (`/g/...`) open directly in the app.

## Two channels

There are two separate Android apps, and you can install both side by side:

- **ConCurrent** (`app.concurrent.android`), connected to `concurrent.sigterm.vodka` (stable).
- **ConCurrent Nightly** (`app.concurrent.android.nightly`), connected to `nightly.concurrent.sigterm.vodka` (nightly), with its own icon and a dusk sky in the header.

Each channel has its own server, accounts and devices.

## Home-screen widgets

![The Android widget in the light theme](../images/widget-day.webp)

![The Android widget in the dark theme](../images/widget-night.webp)

Add a widget from your launcher's widget picker under **ConCurrent**. You can place several widgets for the same device or different devices.

1. Dropping the widget on your home screen opens the setup page inside ConCurrent.
2. Pick the **Device**, **Mode**, starting **Level** and **Lasts** (duration), then tap **Save widget**. If you may use **Shock**, you can also have it [vibrate before a shock](control.md#vibrate-before-a-shock).
3. Long-press the widget later to change its setup.

On the home screen:

- Tap a mode button on the widget to switch modes (if your permission allows more than one). A short widget hides the mode row.
- Tap **−** and **+** to move the level in steps of 5, up to your limit. Changing the mode or level sends nothing.
- Tap the main button (such as `Shock 30% · 1 s`) to send once. One tap is one request, with no retries and no offline queue.
- The main button is **Stop** while a shot is on its way, and during a shot of 3 seconds or more. It also stops a shot that is slow to arrive.
- Tap the status line (`Idle`, `Running · 20%`, `Busy`, `Offline`) to refresh it. Tap anywhere else on the widget to open ConCurrent.
- The widget follows your phone's light or dark theme and the **Language** and **Colours** chosen in **Your account**, where **Colours** is in **Accessibility**.

A widget can do what you may do at that moment and no more. To take one back, remove it from the home screen. If you uninstall the app, or leave the phone off for a month, its widgets stop working by themselves.

## Notification while wearing a device

If you own the device, the Android app can keep a notification on your phone while the device is **Worn** so you can pause or take it off without opening the app (including from the lock screen):

- It says who used the device last, with the mode, the intensity and the time, such as `Vera · Shock 30% · 21:40`. After many uses in a row it can take up to ten seconds to catch up.
- Tap **Pause 10 min** or **Take it off** directly on the notification.
- During a pause, the buttons change to **+10 min**, **Resume** and **Take it off**.
- The app offers to turn it on via a strip under the header while worn and the first time you tap **I'm wearing it**. You can turn it on or off any time by tapping the **Worn** light on **Control** and choosing **Notification on this phone** or **Remove the notification**.

## Hub on a USB cable

If you own a PiShock hub, with its own firmware or with OpenShock, you can plug it into your Android phone with a USB cable. USB is then one more way to that hub, next to Wi-Fi, and works also with the screen off.

1. Plug the hub into the phone and allow ConCurrent to use it. You may need a USB-C adapter.
2. ConCurrent opens by itself. Check that each shocker is paired with the right device. With OpenShock, tick your devices or give the new one a name.
3. Tap **Turn USB on**, or **Add** for a new one.
4. With OpenShock, a shocker that this hub never had is paired next: hold down its button until it blinks fast, tap **Pair**, and say whether it vibrated. After **No**, ConCurrent tries again and then the other kinds of shocker. You can pair it again at any time in the **Connection** of its device.

A PiShock shocker may be hard to reach with some versions of OpenShock. If it does not react, move the hub off what it lies on and try again. [What is known about it](../developers/drivers.md#pishocks-shocker-may-not-hear-it).

To add another shocker later, tap the notification, or **Set up** on it with OpenShock. **Devices**, **Add**, the firmware of the hub and **USB** opens the same.

A hub with OpenShock can also get its Wi-Fi here, and then work without the phone: see [ConCurrent Bridge](bridge.md).

The people you share the device with keep using ConCurrent as before. Your phone receives what they send from the server and passes it to the hub, inside the same limits.

- The notification has a button to stop the device and another to turn USB off. It says `Not confirmed` when the hub was told to stop but the server did not answer, until it does. You can also turn it off from any browser: open the device in **Devices**, tap **Connection** and **Remove**.
- USB stays turned on when you unplug the hub or the phone loses its connection. Meanwhile ConCurrent uses Wi-Fi, if the device has it.
- The limits you set on PiShock's own website do not apply over USB. The ones in ConCurrent do.
- A PiShock hub with its own firmware takes about 45 seconds to start, and needs its Wi-Fi to do it. With OpenShock it is ready in a few seconds, without Wi-Fi.

### On a computer

In Chrome or Edge, open **Devices**, tap **Add**, pick the firmware of the hub and then **USB**. For a device that you have already, open it and tap **Connection** and **Add**. Choose the port of the hub, and set it up as on the phone. The hub works while ConCurrent is open in that browser, also in a tab that you are not looking at.

Signing out turns USB off in that browser. After you sign in again, turn it on in the same way. Your shockers do not have to be paired again.

### USB or Wi-Fi

When a device has both, tap its name on **Control** and then **Connection**, which says the one in use. Choose **USB**, **Wi-Fi** or **Automatic**, which is USB while the hub is there. With **Switch if it fails**, the other one takes over when the first does not work. What PiShock or OpenShock refuses, such as a level above your limit there, does not go over USB instead. Each person chooses for themselves.

### Without internet

On the phone that has the hub, the app opens **Control** in **Offline mode** when there is no connection. A PiShock hub with its own firmware has to have started with Wi-Fi. If the connection is lost while you are using it, tap **Offline mode**. It has the same modes, rhythms and games, except for the heart-rate band. Nobody else can send over USB meanwhile, but they still can over Wi-Fi if the device has it. What you send is not added to its history. If you take the device off or pause it there, the others find it like that when the connection is back. If you put it on there, put it on again in ConCurrent afterwards.

## Updates

The web screens update automatically with the server, while the Android APK updates by hand. **Offline mode** comes inside the APK, so it can be older than the rest until you update. When a newer APK is published for your channel, ConCurrent shows a strip under the header with **Download** and **Later**. You can also open **Your account** and tap **Update the app** to download the APK from GitHub and install it over the existing app.

These apps only open our servers. For your own see [An Android app of your own](deploy.md#an-android-app-of-your-own).

## iPhone button

There is no native iOS app. A button made with Apple's **Shortcuts** app works from the home screen, the Shortcuts widget, the Action button, Apple Watch and Siri:

1. In ConCurrent on your iPhone, open **Your account** and tap **iPhone button**.
2. Pick the **Device**, **Mode**, **Level** and **Lasts** and tap **Create button**, or tap **Create a stop button**. You get an address such as `https://<host>/b/ck_...`, shown once. Tap **Copy the address**.
3. Open **Shortcuts**, create a shortcut with the **Get Contents of URL** action and paste the address.
4. Tap **Show More** and change the method from GET to **POST**. GET returns `405`, so link previews never trigger it.
5. In the shortcut details, tap **Add to Home Screen**.

Anyone with that address can trigger that one button within your current permission. To revoke a button, open **Integrations** in **Access** and tap **Remove** next to it under **Buttons**. The owner of a device sees everybody's.
