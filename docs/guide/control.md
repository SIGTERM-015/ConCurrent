# Controlling a device

Open **Control** to drive the selected device. The big number is the level that the next touch sends, and beside it is your limit when you have one. The light next to the name says **Worn**, or **Sending** while you hold the print. When the print cannot be used, a stamp on it says why: **Not worn**, **Paused**, **Busy**, **Off**, **Offline**, **View only** or **No access**.

![Holding the print sends vibration at 52%](../images/control.webp)

## Modes

The symbol beside the level is the mode. Tap it to choose **Vibration**, **Sound** or **Shock**. Only modes allowed by your permission appear. **Shock** is never selected by default: if it is the only mode you can use, the screen shows **Pick a mode** until you choose it yourself.

At rest the print is dry. While you send, ink spreads from your finger, and there is more of it the higher the level. Red ink is only for **Shock**.

### Vibrate before a shock

With **Shock** selected, **Vibrate before** appears under the print. Tap it to have a short vibration one second before the shock: **Every shock**, or only **The first in any** 10 minutes, or any other time from 1 minute to 24 hours.

While it vibrates, the print turns to the ink of a vibration and the screen says how strong the shock will be. Let go to have none, or tap again in the ways that run by themselves. Then the red ink grows from your finger until the shock.

This phone remembers what you choose. If the owner of the device requires it, the row says so, and you can only make it more often. A rhythm has one at the start, not before each beat.

## Ways of touching

Pick how the print reacts in the **Way of touching** row under the print. The numbers are always in the same place: the level at the left of the print, and the time or the speed at the right. Drag a number to change it a lot. Tap **−** or **+** to change it one step, or keep them pressed to go on. When there are two levels, **−** and **+** move the filled one, which is the last you touched.

- **Slide.** Hold the print and slide up to increase the level, or down to lower it. Lift your finger to stop. **−** and **+** at the left set the level that the touch begins with. You can also use a keyboard: Space or Enter holds, and the Up and Down arrow keys move the level.
- **Rings.** Hold a ring on the print. Rings further out are stronger. Lift your finger to stop.
- **Tap.** Set the level and **Lasts**, from 0.3 to 10 seconds. Tap the print once to send a single shot. Tap again to stop it early.
- **Random.** Set the lowest and highest level, and **Up to** for the longest time. Tap once to send a random level and duration within those limits. Tap again to stop.
- **Rhythm.** Pick one of five patterns (**Pulse**, **Wave**, **Ramp**, **Heartbeat** or **Steps**), set the lowest and highest level and the **Speed**, then tap the print to start. Tap again to stop.
- **Games.** Play **Roulette** or **Guess** within your allowed modes and limits. See [Mini-games](mini-games.md).
- **Heart.** Connect a Bluetooth heart-rate band so your pulse sets the level. This option appears only in browsers with Web Bluetooth (Chrome and Edge on Android and desktop, not Safari or Firefox). Tap **Connect band**, choose a rule (**Beats**, **Gradual**, **Above** or **Below**), adjust the dials and tap the print to start or stop. Readings stay in the page and are never sent to the server. See [Sports bands](#sports-bands).

![A wave rhythm between 10 and 40%](../images/rhythm.webp)

## Sports bands

Any band or chest strap that shares its pulse over the standard Bluetooth Heart Rate service can drive the print. On many wristbands you first turn on an option with a name like "share heart rate" or "heart rate broadcast".

1. Open ConCurrent in Chrome or Edge, on Android or on a computer. Safari and Firefox have no Web Bluetooth, so the option is not shown there.
2. On **Control**, choose **Heart** and tap **Connect band**.
3. Choose what the pulse does, adjust the dials and tap the print to start and to stop.

| Rule | What it does |
| --- | --- |
| **Beats** | One hit with each heartbeat, stronger the faster it beats |
| **Gradual** | A continuous level that grows with the pulse |
| **Above** | The chosen level while the pulse is above the limit (50 to 190 bpm) |
| **Below** | The chosen level while the pulse is below the limit (50 to 190 bpm) |

Everything stays within your limits, like any other touch. Readings stay in the page and are never sent or stored. If no reading arrives for five seconds, output rests until readings return. It has been tested with a simulated band only.

## Several devices at once

If you have access to more than one device, tap its name at the top of **Control**, then **At the same time**. Select the extra devices you want and tap **Done**.

They all follow the first device with the same mode. The level is a share of what each one allows: at 50%, a device with a limit of 100 gets 50, and one with a limit of 40 gets 20. The screen shows what each one gets. The first touch starts at 20% of each limit at most.

OpenShock.app takes a limited number of orders a minute for all the devices of an account. With several of them at once, a change of level can take a second or two to reach each one, and a rhythm goes slower. A stop goes at once.

If one device is paused, not worn, busy or refuses the mode, it drops out with a note while the rest keep going until your next touch.

## Another device, or another connection

Tap the name of the device at the top of **Control** to change to another one. If the device can be reached over both USB and Wi-Fi, **Connection** is there too: **Automatic**, **USB** or **Wi-Fi**. With **Switch if it fails** on, what cannot go one way goes the other. With a single device, the name opens **Connection** at once.

What a device refuses, such as a level over its limit, is not tried again the other way.

## History

Tap the clock at the top to see everything that reached the device in the last 30 days: who sent it, the mode, the highest intensity, how long it lasted and when.

- Only the owner of a device sees its history.
- People keep the name you had given them at that moment, also after you remove them. If someone deletes their account, what they sent goes too. A public link or an API key shows its own name, and an integration shows who authorised it and its name.
- If someone changes the mode without lifting their finger, each mode is a separate entry.
- What was refused, for example for being over someone's limits, is not in the list.

## One person at a time

One person drives a device at a time. While someone else is using it, the print shows **Busy**, and the owner sees **In use**.

- If you are the owner, touching the print takes over at once.
- Anyone else waits until the device is free.

## Stopping

Lift your finger in **Slide** or **Rings**, or tap the print again in **Tap**, **Random**, **Rhythm**, **Games** or **Heart**. Leaving the screen, turning the phone or switching devices also stops your output. Another size of the window, as when a keyboard opens, does not.

If a linked device does not confirm that it stopped, a bar stays at the top of the screen with **Stop again**. Anyone who can see the device can send a stop, even during a cooldown or outside a schedule.

## Appearance and language

Open **Your account** in the top corner to change **Language** between English and Spanish. In **Appearance**, **Theme** is **Automatic**, **Light** or **Dark**. In **Accessibility**, **Colours** changes the two inks of the print, and of the Android widgets: **Colour blind** is for protanopia, deuteranopia and tritanopia, and **No colour** for achromatopsia, where **Shock** also has a torn print. This browser remembers it. If you own a device, **Your account** also has [**Vibrate before Shock**](sharing.md#vibrate-before-a-shock) for all of them, and **Profile** has the name that the people you invite see.

## What changed

When the server has a newer version, a page that stayed open goes to it by itself once nobody is using it. Until then a strip under the header offers **Update** and **Later**.

Open **Your account** and tap **What’s new** to see what changed in the last releases. A dot on the button of your account says that there is something you have not seen in this browser. A server that somebody built from the code, and not from a release, has no such row.
