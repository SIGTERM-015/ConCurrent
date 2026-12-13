---
title: Mini-games
description: The two proposed games and the permissions that would govern play.
status: planned
---

Two games are planned for the remote. **Russian roulette** would use chance to determine the outcome of a round. **Guess the intensity** would ask the player to identify the intensity used in a round. Neither game is playable today.

## Permission to play

An owner will be able to allow games on one device without enabling them on another. The planned `games` grant field will control who may start a game. Each command during play will also have to fit the player's allowed modes, intensity and duration caps, cooldown and time window. The emergency stop will take priority during play.

See [the grant fields](../concepts/#what-a-grant-allows) for the full set of limits.
