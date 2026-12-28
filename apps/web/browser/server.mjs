// Serves the built web app next to a small Worker stand-in that keeps everything in memory. Every request and
// live message is checked against the shared contract, and so is every answer. The provider is scripted.
import {
  AccountSchema,
  checkCommand,
  CommandSchema,
  ConfigViewSchema,
  ConnectionInputSchema,
  ConnectionViewSchema,
  ConsentAnswerSchema,
  ConsentInputSchema,
  ConsentViewSchema,
  IntegrationViewSchema,
  DeviceKeyCreatedSchema,
  DeviceKeyInputSchema,
  DeviceKeyViewSchema,
  PushKeyViewSchema,
  PushSubscriptionSchema,
  ToldAnswerSchema,
  DeviceLinkSchema,
  DeviceMemberViewSchema,
  DeviceSchema,
  DeviceViewSchema,
  ErrorBodySchema,
  GrantSchema,
  HistoryViewSchema,
  InvitationAcceptedSchema,
  InvitationPreviewSchema,
  InvitationSchema,
  InvitationViewSchema,
  LiveFrameSchema,
  LiveMessageSchema,
  MeViewSchema,
  ShockerOptionSchema,
  StateFrameSchema,
  strictestWarn,
  invitationCode,
} from '@concurrent/core';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { z } from 'zod';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json' };
export const CLERK_HOST = 'clerk.test';
const OWNER_GRANT = { view: true, vibrate: true, sound: true, shock: true, maxIntensity: 100, maxDuration: null, cooldown: 0, games: true, webhooks: true };
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (sub, lifeSec) => {
  const iat = Date.now() / 1000;
  return `${b64({ alg: 'none' })}.${b64({ sub, iat, exp: iat + lifeSec })}.sig`;
};

export async function startServer(port, dist = process.env.DIST ? pathToFileURL(process.env.DIST + '/') : new URL('../dist/', import.meta.url)) {
  const w = {
    dist,
    /** What the Worker says of a nightly in the page. */
    nightly: false,
    /** Who runs the server, which gives it a privacy page and terms. */
    contact: null,
    /** Seconds a sign-in token lasts. */
    tokenLife: 60,
    /** What the provider says about an account, and about each stop. */
    providerError: null,
    stopRefused: null,
    shockers: [
      { remoteId: 'shocker:1001', name: 'Collar azul', shared: false, problem: null },
      { remoteId: 'share:ABC123', name: 'Banda (Inés)', shared: true, problem: 'paused' },
      { remoteId: 'shocker:1002', name: 'Viejo', shared: false, problem: 'old_firmware' },
    ],
    /** What the integration that sends people here asks for. Null when nobody knows it. */
    asks: null,
    requests: [],
    messages: [],
    /** The history of every device, newest first, in pages of this many. */
    uses: [],
    historyPage: 50,
    /** Anything that broke the contract. Tests expect it to stay empty. */
    violations: [],
    /** The vibration before a shock goes on, for as long as the finger stays. */
    warning: false,
    reset() {
      for (const s of w.sockets) s.ws.terminate();
      Object.assign(w, {
        dist, nightly: false, contact: null, tokenLife: 60, providerError: null, stopRefused: null, requests: [], messages: [], violations: [], warning: false,
        asks: null, uses: [], historyPage: 50, integrations: [], pushes: [], spaces: [], devices: [], connections: [], keys: [], members: [], invitations: new Map(), outputs: new Map(), sockets: new Set(),
      });
    },
    token: (sub) => jwt(sub, w.tokenLife),
    hits: (method, path) => w.requests.filter((r) => r.method === method && path.test(r.path)),
    /** A person with a linked device, ready to use. `shocker` is the number PiShock gave it. */
    seed({ linked = true, kind = 'pishock', online = null, shocker = null } = {}) {
      const space = { id: randomUUID(), name: 'Mi espacio', ownerId: 'ada' };
      const device = { id: randomUUID(), name: 'Collar', spaceId: space.id, kind, online, shocker, worn: true, warn: null, paused: false, pausedUntil: null };
      w.spaces.push(space);
      w.devices.push(device);
      w.members.push({ spaceId: space.id, userId: 'ada', name: 'Ada', grants: {} });
      if (linked) w.connections.push({ id: randomUUID(), spaceId: space.id, kind, label: 'Casa', createdAt: new Date().toISOString(), deviceIds: [device.id] });
      return { space, device };
    },
    drop: (code) => {
      for (const s of [...w.sockets]) code ? s.ws.close(code) : s.ws.terminate();
    },
    warn: () => {
      w.warning = true;
      for (const s of w.sockets) send(s, frameOf(s.device, s.actor));
    },
    push: (frame) => {
      for (const s of w.sockets) send(s, frame);
    },
    sockets: new Set(),
  };
  w.reset();

  const checked = (schema, value, where) => {
    const result = schema.safeParse(value);
    if (!result.success) w.violations.push(`${where}: ${result.error.message}`);
    return value;
  };
  /** The hub is on the cable of a phone, which has a key for it. */
  const onCable = (id) => w.keys.some((k) => k.deviceId === id && k.cable);
  const isLinked = (id) => onCable(id) || w.connections.some((c) => c.deviceIds.includes(id));
  const outputOf = (id) => {
    if (!w.outputs.has(id)) w.outputs.set(id, { mode: null, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: null, stopUnconfirmed: false });
    return w.outputs.get(id);
  };
  /** The state as `actor` sees it. */
  const frameOf = (id, actor) => ({ type: 'state', simulated: !isLinked(id), ...outputOf(id), busy: [...w.sockets].some((s) => s.device === id && s.holding && s.actor.id !== actor.id), warning: w.warning, ...(w.warning && { requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: null }) });
  const send = (s, frame) => s.ws.send(JSON.stringify(checked(LiveFrameSchema, frame, 'frame')));
  const broadcast = (id) => {
    for (const s of w.sockets) if (s.device === id) send(s, frameOf(id, s.actor));
  };
  /** When each one-shot is over. */
  const ends = new Map();
  /** Ends what is no longer allowed, and tells everyone to look again. */
  const changedOn = (id) => {
    for (const s of w.sockets) {
      if (s.device !== id) continue;
      const now = accessTo(s.actor, id);
      const error = now && !now.worn ? 'not_worn' : now?.grant.paused ? 'paused' : null;
      if (s.holding && error) s.mustLift = true, s.lift(), send(s, { type: 'error', error });
      send(s, { type: 'access' });
    }
  };
  function set(id, mode, level) {
    clearTimeout(ends.get(id));
    w.outputs.set(id, { mode, requestedLevel: level, acknowledgedLevel: level, lastAckAt: Date.now(), stopUnconfirmed: false });
    broadcast(id);
  }
  function stop(id) {
    for (const s of w.sockets) if (s.device === id && s.pressing) s.mustLift = true;
    set(id, null, 0);
    if (!w.stopRefused) return true;
    w.outputs.get(id).stopUnconfirmed = true;
    broadcast(id);
    return false;
  }

  function actorOf(token) {
    const [, code] = /^cg_([0-9A-Z-]{14})_[\w-]+$/.exec(token) ?? [];
    const open = w.invitations.get(code);
    if (code) return open && open.kind !== 'member' ? { kind: 'guest', id: code, expires: Number.MAX_SAFE_INTEGER, invitation: open } : null;
    try {
      const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
      if (claims.exp * 1000 <= Date.now()) return null;
      return { kind: 'member', id: claims.sub, expires: Math.floor(claims.exp * 1000) };
    } catch {
      return null;
    }
  }
  /** What this person may do with a device, or null. */
  function accessTo(actor, id) {
    const device = w.devices.find((d) => d.id === id);
    if (!device) return null;
    const owner = w.spaces.find((s) => s.id === device.spaceId)?.ownerId === actor.id;
    const grant = owner ? OWNER_GRANT : actor.invitation ? (actor.invitation.devices.includes(id) ? actor.invitation.grant : null) : w.members.find((m) => m.userId === actor.id)?.grants[id];
    if (device.pausedUntil && Date.parse(device.pausedUntil) <= Date.now()) Object.assign(device, { paused: false, pausedUntil: null });
    return grant ? { device, owner, actor, worn: device.worn, grant: owner ? grant : lent(grant, device) } : null;
  }
  const lent = (grant, device) => {
    const warn = strictestWarn(grant.warn, device.warn);
    return { ...grant, ...(device.paused && { paused: true }), ...(warn !== undefined && { warn }) };
  };
  const toldOf = (member, id) => ({ told: !!member?.told?.[id], takes: member?.takes?.[id] ?? null });
  const viewOf = ({ device, owner, grant, actor }) => {
    const space = w.spaces.find((s) => s.id === device.spaceId);
    const { id, name, spaceId, kind, online, shocker = null } = device;
    const ownerName = w.members.find((m) => m.spaceId === spaceId && m.userId === space.ownerId)?.name ?? null;
    return { id, name, spaceId, kind, owner, grant, ownerName, ...(owner ? { told: false, takes: null } : toldOf(w.members.find((m) => m.userId === actor.id), id)), worn: device.worn, warn: device.warn, paused: device.paused, pausedUntil: device.pausedUntil, linked: isLinked(id), cable: onCable(id), shocker: owner ? shocker : null, online: isLinked(id) ? online : null, lastUse: (owner && w.uses[0]) || null };
  };

  const linkView = (id) => {
    const { kind, name = null, grant, devices } = w.invitations.get(id);
    return { id, kind, name, grant, devices };
  };
  const integrationView = ({ id, name, returnsTo, modes, userId, grants }, device, actor) => ({
    id, name, returnsTo, modes, mine: userId === actor.id, userName: w.members.find((m) => m.userId === userId)?.name ?? null, grant: grants[device],
  });
  function previewOf(id) {
    const invitation = w.invitations.get(id);
    if (!invitation || invitation.kind === 'key') return fail(404, 'invitation_not_found');
    const devices = w.devices.filter((d) => invitation.devices.includes(d.id));
    const ownerName = w.members.find((m) => m.userId === w.spaces.find((s) => s.id === devices[0].spaceId).ownerId)?.name ?? null;
    return ok(InvitationPreviewSchema, { kind: invitation.kind, ownerName, devices: devices.map((d) => d.name), grant: invitation.grant, used: !!invitation.usedBy });
  }
  const fail = (status, error, detail) => ({ status, schema: ErrorBodySchema, body: { error, ...(detail && { detail }) } });
  const ok = (schema, body, status = 200) => ({ status, schema, body });
  const none = { status: 204 };

  function route(method, path, query, body, actor) {
    const [, collection, id, sub, subId, leaf] = path.split('/');
    const read = (schema) => {
      const parsed = schema.safeParse(body);
      if (!parsed.success) w.violations.push(`${method} ${path}: ${parsed.error.message}`);
      return parsed.data;
    };
    const key = `${method} ${collection}${id ? '/:id' : ''}${sub ? '/' + sub : ''}${subId ? '/:id' : ''}${leaf ? '/' + leaf : ''}`;
    const access = collection === 'devices' && id ? accessTo(actor, id) : null;
    if (collection === 'devices' && id && !access) return fail(404, 'device_not_found');
    const space = collection === 'spaces' && id ? w.spaces.find((s) => s.id === id && s.ownerId === actor.id) : null;
    if (collection === 'spaces' && id && !space) return fail(404, 'space_not_found');
    const owned = /members|grants|invitations|link|history/.test(sub ?? '') || (sub === 'told' && subId) || (method === 'DELETE' && collection === 'devices');
    if (access && owned && !access.owner) return fail(404, 'device_not_found');
    const unconfirmed = (ids) => ids.map(stop).includes(false) && query.get('force') !== 'true';

    switch (key) {
      case 'GET me': {
        const mine = w.spaces.filter((s) => s.ownerId === actor.id || w.members.some((m) => m.spaceId === s.id && m.userId === actor.id));
        return ok(MeViewSchema, { actor: { kind: actor.kind, id: actor.id, expires: actor.expires }, spaces: mine });
      }
      case 'DELETE me': {
        const mine = w.spaces.filter((s) => s.ownerId === actor.id).map((s) => s.id);
        if (unconfirmed(w.devices.filter((d) => mine.includes(d.spaceId)).map((d) => d.id))) return fail(409, 'stop_unconfirmed');
        w.spaces = w.spaces.filter((s) => !mine.includes(s.id));
        w.devices = w.devices.filter((d) => !mine.includes(d.spaceId));
        w.members = w.members.filter((m) => m.userId !== actor.id && !mine.includes(m.spaceId));
        return none;
      }
      case 'POST spaces': {
        const created = { id: randomUUID(), name: body.name, ownerId: actor.id };
        w.spaces.push(created);
        w.members.push({ spaceId: created.id, userId: actor.id, name: null, grants: {} });
        return ok(z.any(), created, 201);
      }
      case 'GET devices':
        return ok(z.array(DeviceViewSchema), w.devices.map((d) => accessTo(actor, d.id)).filter(Boolean).map(viewOf));
      case 'GET devices/:id':
        return ok(DeviceViewSchema, viewOf(access));
      case 'POST spaces/:id/devices': {
        const input = read(DeviceSchema.pick({ name: true, kind: true }));
        const device = { id: randomUUID(), spaceId: id, online: null, worn: true, warn: null, paused: false, pausedUntil: null, ...input };
        w.devices.push(device);
        return ok(DeviceViewSchema, viewOf(accessTo(actor, device.id)), 201);
      }
      case 'PATCH devices/:id':
        if ('paused' in body || body.worn === false) access.device.pausedUntil && Object.assign(access.device, { paused: false, pausedUntil: null });
        Object.assign(access.device, body.pausedUntil && { paused: true }, body);
        changedOn(id);
        return ok(DeviceViewSchema, viewOf(access));
      case 'DELETE devices/:id':
        if (unconfirmed([id])) return fail(409, 'stop_unconfirmed');
        w.devices = w.devices.filter((d) => d.id !== id);
        return none;
      case 'PUT devices/:id/link': {
        const link = read(DeviceLinkSchema);
        if (unconfirmed([id])) return fail(409, 'stop_unconfirmed');
        for (const c of w.connections) c.deviceIds = c.deviceIds.filter((d) => d !== id);
        w.connections.find((c) => c.id === link.connectionId).deviceIds.push(id);
        broadcast(id);
        return ok(DeviceViewSchema, viewOf(access));
      }
      case 'DELETE devices/:id/link':
        if (unconfirmed([id])) return fail(409, 'stop_unconfirmed');
        for (const c of w.connections) c.deviceIds = c.deviceIds.filter((d) => d !== id);
        broadcast(id);
        return ok(DeviceViewSchema, viewOf(access));
      case 'GET devices/:id/history': {
        const rest = w.uses.filter((use) => use.id < Number(query.get('before') ?? Infinity));
        const uses = rest.slice(0, w.historyPage);
        return ok(HistoryViewSchema, { uses, next: rest.length > uses.length ? uses.at(-1).id : null });
      }
      case 'GET devices/:id/members':
        return ok(
          z.array(DeviceMemberViewSchema),
          w.members.filter((m) => m.spaceId === access.device.spaceId).map((m) => {
            const owner = w.spaces.find((s) => s.id === m.spaceId).ownerId === m.userId;
            return { userId: m.userId, name: m.name, kind: owner ? 'owner' : 'member', grant: owner ? OWNER_GRANT : (m.grants[id] ?? null), ...toldOf(m, id), reachable: w.pushes.some((p) => p.userId === m.userId) };
          }),
        );
      case 'PUT devices/:id/grants/:id': {
        const grant = read(GrantSchema);
        w.members.find((m) => m.userId === subId).grants[id] = grant;
        changedOn(id);
        return ok(GrantSchema, grant);
      }
      case 'POST devices/:id/invitations': {
        const invitation = read(InvitationSchema);
        const link = invitationCode(randomUUID().replaceAll('-', '').slice(0, 12));
        w.invitations.set(link, invitation);
        return ok(InvitationViewSchema, linkView(link), 201);
      }
      case 'GET devices/:id/invitations':
        return ok(z.array(InvitationViewSchema), [...w.invitations.keys()].filter((i) => !w.invitations.get(i).usedBy).map(linkView));
      case 'PUT spaces/:id/invitations/:id/grant':
        w.invitations.get(subId).grant = read(GrantSchema);
        return ok(InvitationViewSchema, linkView(subId));
      case 'POST invitations/:id/accept': {
        const invitation = w.invitations.get(id);
        if (!invitation) return fail(404, 'invitation_not_found');
        const [deviceId] = invitation.devices;
        const { spaceId } = w.devices.find((d) => d.id === deviceId);
        if (w.spaces.find((s) => s.id === spaceId).ownerId === actor.id) return fail(409, 'own_invitation');
        if (invitation.usedBy && invitation.usedBy !== actor.id) return fail(410, 'invitation_used');
        if (!invitation.usedBy) w.members.push({ spaceId, userId: actor.id, name: invitation.name ?? null, grants: { [deviceId]: invitation.grant } });
        invitation.usedBy = actor.id;
        return ok(InvitationAcceptedSchema, { deviceIds: [deviceId] });
      }
      case 'DELETE spaces/:id/members/:id':
        w.members = w.members.filter((m) => m.userId !== subId);
        return none;
      case 'DELETE spaces/:id/invitations/:id':
        w.invitations.delete(subId);
        return none;
      case 'PATCH spaces/:id/members/:id': {
        const member = w.members.find((m) => m.userId === subId);
        member.name = body.name;
        return ok(z.any(), { spaceId: id, userId: subId, name: body.name });
      }
      case 'GET spaces/:id/connections':
        return ok(z.array(ConnectionViewSchema), w.connections.filter((c) => c.spaceId === id).map(({ spaceId: _, ...c }) => c));
      case 'POST spaces/:id/connections': {
        const { label, account } = read(ConnectionInputSchema);
        checked(AccountSchema, account, 'account');
        const view = { id: randomUUID(), kind: account.kind, label, createdAt: new Date().toISOString(), deviceIds: [] };
        w.connections.push({ ...view, spaceId: id });
        return ok(ConnectionViewSchema, view, 201);
      }
      case 'DELETE spaces/:id/connections/:id': {
        const connection = w.connections.find((c) => c.id === subId);
        if (unconfirmed(connection.deviceIds)) return fail(409, 'stop_unconfirmed');
        w.connections = w.connections.filter((c) => c.id !== subId);
        connection.deviceIds.forEach(broadcast);
        return none;
      }
      case 'GET spaces/:id/connections/:id/shockers':
        if (!w.connections.some((c) => c.id === subId)) return fail(404, 'not_found');
        return w.providerError ? fail(502, 'provider_error', w.providerError) : ok(z.array(ShockerOptionSchema), w.shockers);
      case 'POST devices/:id/commands': {
        const command = read(CommandSchema);
        const check = checkCommand(access, command, Date.now(), null);
        if (!check.allowed) return fail(403, check.reason);
        set(id, check.clamped.mode, check.clamped.intensity);
        ends.set(id, setTimeout(() => set(id, null, 0), check.clamped.durationMs));
        return ok(StateFrameSchema, frameOf(id, actor));
      }
      case 'POST devices/:id/keys': {
        const { name, shot = null, notice, cable } = read(DeviceKeyInputSchema);
        if (cable && !access.owner) return fail(403, 'owner_required');
        const secret = 'ck_' + randomUUID().replaceAll('-', '').padEnd(43, 'x');
        const key = { id: randomUUID(), deviceId: id, userId: actor.id, name, shot, notice: !!notice, cable: !!cable, createdAt: new Date().toISOString() };
        if (cable) w.keys = w.keys.filter((k) => k.deviceId !== id || !k.cable);
        w.keys.push(key);
        if (cable) changedOn(id);
        return ok(DeviceKeyCreatedSchema, { ...key, secret }, 201);
      }
      case 'GET oauth/:id':
        return w.asks ? ok(ConsentViewSchema, w.asks) : fail(400, 'invalid_client');
      case 'POST oauth/:id': {
        const { devices, grant } = read(ConsentInputSchema);
        const { name, returnsTo, modes } = w.asks;
        w.integrations.push({ id: randomUUID(), name, returnsTo, modes, userId: actor.id, grants: Object.fromEntries(devices.map((d) => [d, grant])) });
        return ok(ConsentAnswerSchema, { redirect: `${w.origin}/app?code=cc_1&state=${query.get('state')}` });
      }
      case 'GET devices/:id/integrations':
        return ok(z.array(IntegrationViewSchema), w.integrations.filter((i) => i.grants[id] && (access.owner || i.userId === actor.id)).map((i) => integrationView(i, id, actor)));
      case 'PUT devices/:id/integrations/:id/grant': {
        const integration = w.integrations.find((i) => i.id === subId);
        integration.grants[id] = read(GrantSchema);
        return ok(IntegrationViewSchema, integrationView(integration, id, actor));
      }
      case 'DELETE devices/:id/integrations/:id':
        w.integrations = w.integrations.filter((i) => i.id !== subId);
        return none;
      case 'PUT devices/:id/told/:id':
      case 'DELETE devices/:id/told/:id': {
        const member = w.members.find((m) => m.userId === subId);
        member.told = { [id]: method === 'PUT' };
        if (member.takes?.[id] === false) member.takes = {};
        changedOn(id);
        return none;
      }
      case 'PUT devices/:id/told':
        w.members.find((m) => m.userId === actor.id).takes = { [id]: read(ToldAnswerSchema).takes };
        changedOn(id);
        return none;
      case 'PUT push':
        w.pushes = [...w.pushes.filter((p) => p.endpoint !== body.endpoint), { ...read(PushSubscriptionSchema), userId: actor.id }];
        return none;
      case 'DELETE push':
        w.pushes = w.pushes.filter((p) => p.endpoint !== body.endpoint || p.userId !== actor.id);
        return none;
      case 'GET push-key':
        return ok(PushKeyViewSchema, { publicKey: 'BPush---' });
      case 'GET devices/:id/keys':
        return ok(z.array(DeviceKeyViewSchema), w.keys.filter((k) => k.deviceId === id));
      case 'DELETE devices/:id/keys/:id': {
        const cable = onCable(id);
        w.keys = w.keys.filter((k) => k.id !== subId);
        if (cable && !onCable(id)) changedOn(id);
        return none;
      }
      case 'POST devices/:id/stop':
        return stop(id) ? ok(StateFrameSchema, frameOf(id, actor)) : fail(502, 'stop_failed', w.stopRefused);
    }
    w.violations.push(`No such route: ${key}`);
    return fail(404, 'not_found');
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString();
    const entry = { at: Date.now(), method: req.method, path: url.pathname, url: req.url, body: text ? JSON.parse(text) : undefined };
    w.requests.push(entry);
    const json = ({ status, schema, body }) => {
      entry.status = status;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(status === 204 ? undefined : JSON.stringify(checked(schema, body, req.method + ' ' + url.pathname)));
    };
    if (url.pathname === '/config')
      return json(ok(ConfigViewSchema, { clerkPublishableKey: 'pk_test_' + btoa(CLERK_HOST + '$'), version: '0.0.0-dev', channel: 'dev' }));
    const preview = req.method === 'GET' && /^\/api\/v1\/invitations\/([^/]+)$/.exec(url.pathname)?.[1];
    if (preview) return json(previewOf(preview));
    if (url.pathname.startsWith('/api/v1/')) {
      const actor = actorOf(req.headers.authorization?.replace(/^Bearer /, '') ?? '');
      return json(actor ? route(req.method, url.pathname.slice(7), url.searchParams, entry.body, actor) : fail(401, 'unauthorized'));
    }
    // Assets, with the single-page fallback of the real deployment.
    const asset = new URL('.' + url.pathname, w.dist);
    const file = url.pathname !== '/' && existsSync(asset) ? asset : new URL('index.html', w.dist);
    res.writeHead(200, { 'content-type': TYPES[extname(file.pathname)] });
    if (extname(file.pathname) !== '.html') return res.end(readFileSync(file));
    const html = readFileSync(file, 'utf8').replace('<html', w.contact ? `<html data-contact="${w.contact}"` : '<html');
    res.end(!w.nightly ? html : html.replace('<html', '<html data-channel="nightly"').replace(/(<link rel="(?:manifest|icon|apple-touch-icon)" href=")/g, '$1/nightly'));
  });

  const sockets = new WebSocketServer({ noServer: true, handleProtocols: (offered) => (offered.has('concurrent.v1') ? 'concurrent.v1' : false) });
  server.on('upgrade', (req, socket, head) => {
    const bearer = req.headers['sec-websocket-protocol']?.split(', ').find((p) => p.startsWith('bearer.'))?.slice(7);
    w.requests.push({ at: Date.now(), method: 'LIVE', path: req.url, url: req.url });
    const actor = bearer && actorOf(bearer);
    const device = req.url.split('/')[4];
    if (!actor || !accessTo(actor, device)) return socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
    sockets.handleUpgrade(req, socket, head, (ws) => {
      const s = { ws, device, actor, pressing: false, mustLift: false, silence: undefined, holding: false };
      w.sockets.add(s);
      send(s, frameOf(device, s.actor));
      const lift = () => {
        clearTimeout(s.silence);
        clearTimeout(s.over);
        if (!s.holding) return;
        s.holding = w.warning = false;
        set(device, null, 0);
      };
      s.lift = lift;
      ws.on('close', () => (lift(), w.sockets.delete(s)));
      ws.on('message', (data) => {
        const raw = JSON.parse(data.toString());
        const message = LiveMessageSchema.safeParse(raw);
        w.messages.push({ at: Date.now(), device, ...raw });
        if (!message.success) return w.violations.push('live: ' + message.error.message);
        if (message.data.type === 'auth') return (s.actor = actorOf(message.data.token)) ?? ws.close(4401);
        if (s.actor.expires <= Date.now()) return ws.close(4401);
        if (message.data.type === 'ready') return;
        if (message.data.type === 'release') {
          s.pressing = s.mustLift = false;
          lift();
          return send(s, frameOf(device, s.actor));
        }
        s.pressing = true;
        if (s.mustLift) return send(s, { type: 'error', error: 'release_required' });
        const access = accessTo(s.actor, device);
        const { mode, level, forMs } = message.data;
        const check = access && checkCommand(access, { mode, intensity: level, durationMs: 1000 }, Date.now(), null);
        if (!check?.allowed) return (s.mustLift = true), send(s, { type: 'error', error: check?.reason ?? 'device_not_found' });
        if (!access.owner && frameOf(device, s.actor).busy) return (s.mustLift = true), send(s, { type: 'error', error: 'busy' });
        for (const other of w.sockets) if (other !== s && other.device === device && other.holding) other.mustLift = true, other.holding = false, clearTimeout(other.silence);
        // A tap with a time of its own ends by itself, and the messages that still come are refused.
        if (!s.holding && forMs !== undefined) s.over = setTimeout(() => ((s.mustLift = true), lift()), forMs);
        s.holding = true;
        clearTimeout(s.silence);
        s.silence = setTimeout(lift, 1500);
        set(device, mode, check.clamped.intensity);
      });
    });
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  w.close = () => {
    w.drop();
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  w.origin = `http://127.0.0.1:${port}`;
  return w;
}
