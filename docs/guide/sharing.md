# Sharing access

Open **Access** to choose who can use your devices and how far each person may go. Each person is there once, with the devices they can use. What is not a person is under [Integrations](#integrations).

![The list of people with access and their devices](../images/access.webp)

## Invite someone

Tap **Invite** and follow the steps:

1. **Who it is for.**
   - **One person.** Creates a personal link and a 12-character code. It says who invites and what they may use. The first person to sign in with their account and tap **Accept** keeps it and appears in the list. They do not need a device of their own.
   - **Public link.** Creates a link that works without an account. Anyone who has it can open **Control**, and people with the link use a device one at a time.
2. **Devices.** Mark one, several or **All**. With a single device this step is skipped.
3. **Name.** The name of the person, or an optional one for a public link. If you have not set **Your name** yet, it is asked here too, so that they know who invited them.
4. **Permissions.** With several devices these are the **General permissions**, and under **By device** you can open one to give it its own. A public link also asks how long it **Lasts**: **Until revoked**, **1 hour**, **4 hours**, **12 hours**, **1 day** or **3 days**.

Tap **Create link**, then **Copy** or **Send**. Personal links that nobody has used yet and public links are under the people, where you can open one to change its permissions or **Revoke** it.

If someone who already has access opens another link of yours, the permissions they had stay as they are, unless they had expired. The link only adds the devices they did not have.

## General permissions and one device

Tap a person to see their **General** permissions and a row for each of your devices. The symbols are the modes they can use, and the number is their limit.

![One person, with a limit of their own on one device](../images/person.webp)

- A device follows the general permissions, and changes with them, while **Use the general ones** is on inside it.
- Tap a device and turn that off to give it its own. A device on one part of the body can have a lower limit than another.
- To go back, turn it on again.

If a change in the general permissions gives someone more on any device, the app lists those devices before it saves.

## Set limits or no limits

![The limits of one person on a device: modes and intensity](../images/limits.webp)

- **With limits.** Choose what they can use (**Vibration**, **Sound**, **Shock**) and the **Max** intensity. Open **More settings** to set **Max continuous time** and **Wait between uses**, allow **See its status** or **Games**, set when it **Expires**, or add a weekly **Schedule, in your time** with **+ Hours**. What is set there can be read without opening it.
- **No limits.** Turns on every mode up to 100% with no time limit, no wait and games allowed. You can still set **Expires** under **More settings**.

Tap **Save** to apply changes. Reducing a permission stops any output that person is running right away.

## Vibrate before a shock

A short vibration can go one second before a shock, so that it does not come as a surprise. If the other person lets go in that second, there is no shock.

- **Required for everyone.** In **Devices**, tap **Vibrate before Shock** and pick **Every shock**, or **The first in any** and a time from 1 minute to 24 hours, which is counted for each person. It is for all your devices, also those you add later. It applies to people, links, keys, webhooks and integrations, and never to you.
- **On one device.** Tap it in **Devices**, then **Vibrate before Shock**. It can have its own, also **Optional** while the rest ask for it. **As on your devices** makes it follow the general one again.
- **Required for one person or link.** Open their permissions and set **Vibrate before** under **More settings**, which is there once they may use **Shock**. It can be more often than all your devices or that one ask for, not less. The row says which of the two asks.
- **Up to each person.** With **Optional**, each person decides on **Control** whether to use it.

## Pause one person or everyone

- **One person.** Use the switch next to them in **Access**. While it is off, nothing they send goes through on any of your devices, also on those you give them meanwhile, and their limits stay as they are. Turn it on again and they can use what they could before. If you had paused each of their devices one by one, it lets them back on all of them.
- **One person on one device.** Tap the person and use the switch next to the device. It stays off when you change the general permissions, and when you turn the person off and on again. While the person is off, turning one device on lets them back on that one alone.
- **A public link.** Use the switch next to it.
- **Everyone.** Tap **Pause everyone**. Everyone else is held back on all your devices while you keep full control. Tap **Resume everyone**, or **Resume** in the bar at the top of the app, to let them back in.
- **Remove someone.** Tap a person, then **Remove access** (and **Remove** to confirm). They lose access to all your devices and any running output stops at once.

For a short timed pause while wearing the device, see [Wearing a device](wearing.md). Who used each one is in its [history](control.md#history).

## Shared with you

Devices that other people shared with you appear in the **Shared with you** section of **Access**, and behind the name of the device on **Control**. From **Shared with you** you can also choose whether you get a notification when an owner puts their device on.

## Integrations

**Integrations**, at the end of **Access**, has what uses your devices and is not a person. Tap it to open or close it. Closed, it says how many there are.

- **API keys.** For your own programs, or for an AI assistant that uses a key. See below.
- **OAuth.** Programs that you or the people you invited authorised. Tap one to see what it may do on each device, change it, switch it off or use **Remove access**.
- **MCP.** The same, for the AI assistants that connected by themselves. See [MCP server](../developers/mcp.md).
- **Webhooks.** What another service may do on one device. See [Webhooks](../developers/webhooks.md).
- **Buttons.** The ones [for an iPhone](android.md#iphone-button), with **Remove**. Android widgets and the notification of a phone are not here: each is taken off on its phone.

If you only use the devices of others, you find there the programs you authorised and your buttons, to take them back.

### API keys

A key (`cc_sk_<code>`) works on the devices you choose and on no other. Tap **Create key**, mark one device, several or **All**, give it a name if you want, and set its permissions. As with people, there are general permissions, and **By device** gives one its own. If your devices are in more than one space, a key is for the devices of one of them.

Use its switch to hold it back on all of its devices, or tap it to change or **Revoke** it. What a program can do with it is in the [API](../developers/api.md).
