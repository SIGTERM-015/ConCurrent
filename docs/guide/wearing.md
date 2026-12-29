# Wearing a device

Every device you own is either **Worn** or **Not worn**. Devices start as worn.

While a device is **Not worn**, nobody can send anything to it, not even you. Commands from the web app, Android widgets, iPhone buttons, REST API, MCP and webhooks are all refused. Stop still works.

## Pause for ten minutes or take it off

Tap the **Worn** light at the top of **Control** to open the sheet:

![The worn device sheet with Pause 10 min and Take it off](../images/worn-sheet.webp)

- **Pause 10 min.** Holds back everyone else for ten minutes while you keep control. Once paused, the same sheet offers **10 more min** to extend it and **Resume** to end it early. A bar at the top of the app also shows the end time with **Resume**.
- **Take it off.** Stops any running output at once, cancels any timed pause and marks the device **Not worn**.
- **Notification on this phone** (Android app only). Turns the persistent Android notification on or off. See [Android app and phone buttons](android.md).

When you are ready to wear it again, tap **I'm wearing it** on **Control**. With more than one device, **Several** is next to it.

## Several devices

If you own more than one device, the same sheet lists them under **Worn**. Mark the ones you are wearing, clear the ones you are not, and tap **Save**. Everything changes at once, and whoever you tell about it gets a single notification.

## Tell chosen people when you put it on

You can choose which invited people get a notification whenever you put a device on (moving it from **Not worn** to **Worn**).

1. Open **Access** and tap a person.
2. Tap **Tell them when I put it on** and switch on the devices you want them to hear about. Only devices that they have a permission on appear.

Nobody receives notifications until they accept:

- The next time they open ConCurrent, a strip at the top says **\<Your name\> wants to tell you when they put it on** with **Turn on** and **No**. They can also change their answer later in **Access** under **Shared with you**.
- On iPhone, web notifications require adding ConCurrent to the home screen first.
- If they tap **No**, the switch turns off and says **They said no**. Turning it back on asks them again.
- If their browser or phone has notifications blocked, the app opens a help sheet explaining how to allow them in Android or browser settings.

When you put the device on, people who are individually paused or whose permission has expired are not notified. While the whole device is paused, nobody is notified.
