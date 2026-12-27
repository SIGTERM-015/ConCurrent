---
title: OAuth for integrations
description: Make a program that other people connect to their devices, without asking them for an API key.
---

A program for your own devices needs only an [API key](../api/). One for other people should not ask them for theirs. With OAuth it sends each person to ConCurrent, they choose the devices and the limits, and the program gets tokens of its own. They see it under **Access**, **Advanced**, **Integrations**, and can change it, switch it off or remove it at any time.

Assistants that speak MCP need none of this page: paste `https://<your worker>/mcp` in them. See [MCP server](../mcp/).

## Register

One request, no account and no waiting:

```sh
curl https://<your worker>/oauth/register \
  -H 'Content-Type: application/json' \
  -d '{"client_name": "My lights", "redirect_uris": ["https://lights.example/callback"], "token_endpoint_auth_method": "client_secret_basic"}'
```

The answer has your `client_id` and, once, your `client_secret`. Keep both.

| Your program | `token_endpoint_auth_method` | `redirect_uris` |
| --- | --- | --- |
| Has a server | `client_secret_basic` or `client_secret_post` | `https://…` |
| Runs on a computer | `none` | `http://127.0.0.1/callback`. The port can change |
| Is an app | `none` | `https://…` or its own scheme, such as `mylights://callback` |

People see the name you chose next to the host you return to. A registration cannot be edited, so register again to change it. One that nobody authorises in 30 days is deleted.

Instead of registering, you can publish a [client ID metadata document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/) at an `https` address and use that address as your `client_id`. It works on every ConCurrent server.

## Scopes

| Scope | What you ask for |
| --- | --- |
| `view` | See the devices and their state, and stop them. The others bring it |
| `vibrate` | Send vibration |
| `sound` | Send sound |
| `shock` | Send shocks |

Ask only for what you use. The person can leave out devices and modes, and sets the maximum intensity, the time and when it ends. Read what you got in `grant`, from `GET /api/v1/devices`.

## A complete example

It runs on a computer with Node 22 and has no dependencies. Save it as `lights.mjs` and run `node lights.mjs https://<your worker>`.

```js
// lights.mjs
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const server = process.argv[2];
const read = async (response) => {
  const body = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(body));
  return body;
};

// 1. Register. A real program does this once and keeps the answer.
const { client_id } = await read(
  await fetch(server + '/oauth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'My lights', redirect_uris: ['http://127.0.0.1/callback'], token_endpoint_auth_method: 'none' }),
  }),
);

// 2. Wait for the person to come back, on any free port.
const verifier = randomBytes(32).toString('base64url');
const state = randomBytes(16).toString('base64url');
const web = createServer();
await new Promise((ready) => web.listen(0, '127.0.0.1', ready));
const redirect_uri = `http://127.0.0.1:${web.address().port}/callback`;
const answer = new Promise((done) =>
  web.on('request', (request, response) => {
    const url = new URL(request.url, redirect_uri);
    if (url.pathname !== '/callback') return response.writeHead(404).end();
    response.end('Done. You can close this page.');
    done(url.searchParams);
  }),
);

// 3. Send them to ConCurrent.
const ask = new URL(server + '/oauth/authorize');
ask.search = new URLSearchParams({
  response_type: 'code',
  client_id,
  redirect_uri,
  scope: 'vibrate',
  state,
  code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  code_challenge_method: 'S256',
});
console.log('Open ' + ask);

// 4. Change the code for tokens.
const back = await answer;
web.close();
if (back.get('state') !== state || back.get('iss') !== new URL(server).origin) throw new Error('This is not the answer to our question');
if (back.has('error')) throw new Error(back.get('error'));
const token = async (fields) =>
  read(await fetch(server + '/oauth/token', { method: 'POST', body: new URLSearchParams({ client_id, ...fields }) }));
let tokens = await token({ grant_type: 'authorization_code', code: back.get('code'), code_verifier: verifier, redirect_uri });

// 5. Use the API. An access token lasts an hour. Then the refresh token gives two new ones: keep both.
async function api(path, body) {
  const send = () =>
    fetch(server + '/api/v1' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + tokens.access_token, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  let response = await send();
  if (response.status === 401) {
    tokens = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
    response = await send();
  }
  return read(response);
}
for (const device of await api('/devices')) {
  await api(`/devices/${device.id}/commands`, { mode: 'vibrate', intensity: 20, durationMs: 1000 });
  console.log(`${device.name}: vibrated, up to ${device.grant.maxIntensity}%`);
}
```

A program with a secret sends it too: in `Authorization: Basic`, or as `client_secret` in the form.

## Tokens

- The code lasts one minute and works once.
- The refresh token changes every time you use it. Save the new one before you do anything else, and never refresh twice at once with the same one. An old one ends the whole authorisation, because it looks like a stolen copy.
- After 60 days without use the person has to authorise again.
- `POST /oauth/revoke` with `token` and `client_id` disconnects. Call it when someone leaves your program.
- Asking the same person again replaces what they chose before.

## What a token can do

It lists the devices it was given, reads them, opens the [live socket](../api/#websocket), sends commands and stops. It cannot reach people, permissions, links, keys or provider accounts.

Anyone who can see a device can authorise an integration on it, not only its owner. The integration can never do more than they can at that moment, and the owner of the device sees it and can limit or remove it. Every command is in the audit log with the name of the integration.

| Answer | Meaning |
| --- | --- |
| `401` | The access token ended or was revoked. Refresh, and if that gives `invalid_grant`, ask again |
| `403` `mode_denied`, `paused`, `expired`, `outside_schedule`, `cooldown` | Not allowed now. Do not insist |
| `404` `device_not_found` | That device is no longer yours to use |
| `409` `not_worn`, `busy` | Nobody is wearing it, or somebody else is using it |

The API sends no CORS headers, so a program that lives only in a web page needs a small server of its own.
