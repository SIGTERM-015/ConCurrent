---
title: Sharing access
description: Invite people or share public links, set per-device limits, pause one person or everyone, see who used your device, and manage devices shared with you.
---

Open **Access** to choose who can use your device and what limits apply to each person.

![The list of people with access, each with a switch](../../../assets/access.webp)

## Invite someone

Tap **+ Invite** under **People** and pick a **Kind of access**:

- **One person.** Creates a personal link and a 12-character code. The first person to open it and sign in with their account keeps it and appears under **People**. They do not need a device of their own. If you have not set **Your name** yet, the form asks for it so they know who invited them.
- **Public link.** Creates a link that works without an account. Anyone who has it can open **Control**, and people with the link use the device one at a time. Pick how long it lasts under **Lasts**: **Until revoked**, **1 hour**, **4 hours**, **12 hours**, **1 day** or **3 days**.

Tap **Create link**, then **Copy link** or **Send** to share it. Pending personal links and active public links appear under **Links**, where you can open one to change its permissions or **Revoke** it.

## Set limits or no limits

When creating a link, or when tapping any person or link later, you set their **Permissions** for this device:

![The limits of one person: modes, intensity and time](../../../assets/limits.webp)

- **With limits.** Choose what they can use (**Vibration**, **Sound**, **Shock**), then set **Intensity**, **Max continuous time** and **Wait between uses**. Open **More settings** to allow **See its status**, allow **Games**, set **Expires**, or add a weekly **Schedule, in your time** with **+ Hours**.
- **No limits.** Turns on every mode up to 100% with no time limit, no wait and games allowed. You can still set **Expires** under **More settings**.

Tap **Save** to apply changes. Reducing a permission stops any output that person is running right away.

## Vibrate before a shock

A short vibration can go one second before a shock, so that it does not come as a surprise. If the other person lets go in that second, there is no shock.

- **Required for everyone.** Tap **Vibrate before a shock** on **Access** and pick **Before every shock**, or **Before the first shock in any 10 min** or another time, which is counted for each person. It applies to people, links, keys, webhooks and integrations, and never to you.
- **Required for one person or link.** Open them and set **Vibrate before**, which appears under **Shock** once they may use it. It can be more often than for everyone, not less.
- **Up to each person.** With **Optional**, each person decides on **Control** whether to use it.

## Pause one person or everyone

- **Switch off one person, link or key.** Toggle the switch next to their name on **Access**. Nothing they send goes through while it is off, and their saved limits stay untouched.
- **Pause everyone.** Tap **Pause everyone** at the top of **People**. Everyone else is held back while you keep full control. A bar appears at the top of the app with **Resume** when you are ready to let them back in.
- **Remove someone.** Tap a person, then tap **Remove access** (and **Remove** to confirm). They lose access to all your devices and any running output stops at once.

For a short timed pause while wearing the device, see [Wearing a device](../wearing/).

## See who used it

Tap **History** on **Access** to see everything that reached your device in the last 30 days: who sent it, the mode, the highest intensity, how long it lasted and when. The row itself already shows the last one.

- Only the owner of a device sees its history.
- People keep the name you had given them at that moment, also after you remove them. If someone deletes their account, what they sent goes too. A public link or an API key shows its own name, and an integration shows who authorised it and its name.
- If someone changes the mode without lifting their finger, each mode is a separate entry.
- What was refused, for example for being over someone's limits, is not in the list.

## Shared with you

Devices that other people shared with you appear in the **Shared with you** section of **Access** (or directly on **Access** if you own no devices) and in the device picker on **Control**. From **Shared with you** you can also see and toggle whether you accept notifications when an owner puts their device on.

## API keys

Open **Advanced** at the bottom of **Access** and tap **+ Create key** to make a key (`cg_<code>`) for your own programs or for an AI assistant using MCP. An API key has its own permissions, appears under **API** with its own switch, and can be edited or revoked at any time. See [Integrations](../../integrations/) and [MCP server](../../mcp/).
