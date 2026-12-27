---
title: Mini-games
description: The two mini-games in the web app and how grants limit play.
---

**Juegos** is one of the ways to touch the print on the control screen, next to *Deslizar*, *Anillos* and the others. The games use the mode chosen at the top (vibration, sound or shock) and the dials at both sides of the print.

- **Ruleta** (roulette): six chambers around the print, one of them live. Each tap tries the next one. The live one sends the level and the time set on the dials. An empty one sends nothing.
- **Adivina** (guess): a tap sends a level drawn at random between the two set on the left dial, and the screen keeps it secret. Whoever felt it marks a guess on the print, and then sees both.

Tapping again while a game is sending, or leaving the screen, stops it.

## Permission to play

The `games` field in a grant controls whether the web app offers the games to a member or guest on that device. What a game sends goes out on the live link like any other touch, so the Worker enforces the player's allowed modes, intensity and duration caps, cooldown, weekly schedule and expiry.

`grant.games` is checked in the web app only, because the Worker sees a game as a normal touch.

See [the grant fields](../concepts/#what-a-grant-allows) for the full set of limits.
