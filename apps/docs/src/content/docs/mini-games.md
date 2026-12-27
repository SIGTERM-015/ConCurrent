---
title: Mini-games
description: The two mini-games in the web app and how grants limit play.
---

**Games** is one of the options under **Way of touching** on **Control**, next to **Slide**, **Rings**, **Tap**, **Random**, **Rhythm** and (in browsers with Web Bluetooth) **Heart**. Both games use the mode chosen at the top (**Vibration**, **Sound** or **Shock**) and the dials on either side of the print.

![Roulette, one of six chambers sends 40% for one second](/ConCurrent/images/games.webp)

- **Roulette.** Six chambers appear around the print, with one live chamber. Set **Level** on the left dial and **Lasts** on the right dial, then tap the print (**Tap to fire**). Each empty chamber shows **Empty** and sends nothing; the live chamber shows **Hit** and sends that shot.
- **Guess.** Set the lowest and highest **Level** on the left dial and **Lasts** on the right dial, then tap **Tap to start**. The app sends a secret level drawn at random from that range and hides it behind `?`. After it finishes (**How much was it?**), mark your guess on the print (higher is stronger) or adjust it with **−** and **+**, then tap **Answer X%** (or press Space or Enter). The app rates how close you were (**Exact**, **Very close**, **Close** or **Far off**) and shows both numbers.

Tapping the print again while a game is sending, or leaving the screen, stops it.

## Permission to play

The `games` field in a grant (under **Access → More settings → Games**) controls whether the web app offers **Games** to a member or guest on that device. Owners always have access to games on their own devices.

What a game sends goes out on the live link like any other touch, so the Worker enforces the player's allowed modes, intensity and duration caps, cooldown, weekly schedule and expiry. `grant.games` is checked in the web app only, because the Worker sees a game as a normal touch.

See [the grant fields](../concepts/#what-a-grant-allows) for the full set of limits.
