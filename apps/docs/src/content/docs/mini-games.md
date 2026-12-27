---
title: Mini-games
description: The two mini-games in the web app and how grants limit play.
---

Two games are built into the web app (**Juegos**, on the control screen):

- **Ruleta rusa** (Russian roulette) — uses chance to decide the outcome of a round.
- **Adivina la intensidad** (Guess the intensity) — asks the player to identify the intensity delivered in a round.

## Permission to play

The `games` field in a grant controls whether the web app allows a member or guest to open and play games on that device. Every command sent during a round still calls `POST /api/v1/devices/{deviceId}/commands`, so the Worker enforces the player's allowed modes, intensity and duration caps, cooldown, weekly schedule, and expiry on every round. Emergency stop always takes priority during play.

Note: `grant.games` is checked in the web client rather than on a dedicated server-side game endpoint; the Worker enforces all output limits on each command.

See [the grant fields](../concepts/#what-a-grant-allows) for the full set of limits.
