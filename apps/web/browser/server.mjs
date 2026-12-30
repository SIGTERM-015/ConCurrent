// Serves the built web app next to a small Worker stand-in that keeps everything in memory. Every request and
// live message is checked against the shared contract, and so is every answer. The provider is scripted.
// apps/worker/test/stand-in.test.mjs asks it and the real Worker for the same, and both have to answer the same.
import {
  AccountSchema,
  BEARER_PROTOCOL,
  CableAnswerSchema,
  CableClockSchema, CableRadioSchema,
  CableOrderSchema,
  changed,
  CLOSE_DENIED,
  CLOSE_EXPIRED,
  checkCommand,
  CommandSchema,
  ConfigViewSchema,
  ConnectionInputSchema,
  ConnectionViewSchema,
  ConsentAnswerSchema,
  ConsentInputSchema,
  ConsentViewSchema,
  IntegrationViewSchema,
  HUB_PREFIX,
  HubCreatedSchema,
  HubInputSchema,
  HubViewSchema,
  DeviceKeyCreatedSchema,
  DeviceKeyInputSchema,
  DeviceKeyViewSchema,
  PushKeyViewSchema,
  radioFrom,
  radioId,
  RadioSchema,
  RadioViewSchema,
  PushSubscriptionSchema,
  ToldAnswerSchema,
  DeviceLinkSchema,
  DeviceSchema,
  DeviceViewSchema,
  ErrorBodySchema,
  GrantChangeSchema,
  grantOn,
  GrantSchema,
  GUEST_PREFIX,
  HEARTBEAT_MS,
  isOver,
  longestMs,
  WornChangeSchema,
  HistoryViewSchema,
  InvitationAcceptedSchema,
  InvitationChangeSchema,
  InvitationPreviewSchema,
  InvitationSchema,
  InvitationViewSchema,
  LiveFrameSchema,
  LiveMessageSchema,
  MeChangeSchema,
  MeViewSchema,
  OWNER_GRANT,
  PauseSchema,
  PersonViewSchema,
  ShockerOptionSchema,
  SOCKET_PROTOCOL,
  StateFrameSchema,
  strictestWarn,
  invitationCode,
} from '@concurrent/core';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { z } from 'zod';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json' };
export const CLERK_HOST = 'clerk.test';
const NOT_CONNECTED = 'The cable phone is not connected';
const HUB_OFFLINE = 'The hub is offline';
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (sub, lifeSec) => {
  const iat = Date.now() / 1000;
  return `${b64({ alg: 'none' })}.${b64({ sub, iat, exp: iat + lifeSec })}.sig`;
};

/** What the account of the provider lists. */
const SHOCKERS = [
  { remoteId: 'shocker:1001', name: 'Collar azul', shared: false, problem: null, number: 1001 },
  { remoteId: 'share:ABC123', name: 'Banda (Inés)', shared: true, problem: 'paused', number: 77 },
  { remoteId: 'shocker:1002', name: 'Viejo', shared: false, problem: 'old_firmware', number: 1002 },
];

export async function startServer(port, dist = process.env.DIST ? pathToFileURL(process.env.DIST + '/') : new URL('../dist/', import.meta.url)) {
  const w = {
    dist,
    /** What the Worker says of a nightly in the page. */
    nightly: false,
    /** Who runs the server, which gives it a privacy page and terms. */
    contact: null,
    /** The addresses that never get an answer. */
    hangs: null,
    /** What is new, by release. A build that is no release has none. */
    news: null,
    /** Seconds a sign-in token lasts. */
    tokenLife: 60,
    /** What the provider says about an account, and about each stop. */
    providerError: null,
    stopRefused: null,
    /** At the address of somebody's own server there is no OpenShock. */
    noServer: false,
    /** The vibration that whoever owns devices wants on those without one of their own. Here only one person does. */
    general: null,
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
      for (const s of [...w.sockets, ...w.cables]) s.ws.terminate();
      Object.assign(w, {
        dist, nightly: false, contact: null, hangs: null, news: null, tokenLife: 60, providerError: null, noServer: false, shockers: SHOCKERS, stopRefused: null, requests: [], messages: [], violations: [], warning: false,
        general: null, asks: null, uses: [], historyPage: 50, integrations: [], pushes: [], spaces: [], devices: [], connections: [], hubs: new Map(), keys: [], cables: new Set(), answers: [], members: [], invitations: new Map(), revoked: [], outputs: new Map(), sockets: new Set(),
      });
    },
    token: (sub) => jwt(sub, w.tokenLife),
    hits: (method, path) => w.requests.filter((r) => r.method === method && path.test(r.path)),
    /**
     * A person with a linked device, ready to use. `shocker` is the number that its account says, `online` is about its Wi-Fi, and
     * `radio` is what the OpenShock account says of it. `usb` is whether its hub is on a cable, when no real socket says it.
     */
    seed({ linked = true, kind = 'pishock', online = null, shocker = null, usb = undefined, radio = null } = {}) {
      const space = { id: randomUUID(), name: 'Mi espacio', ownerId: 'ada' };
      const device = { id: randomUUID(), name: 'Collar', spaceId: space.id, kind, online, shocker, usb, radio, worn: true, warn: null, ownWarn: false, paused: false, pausedUntil: null };
      w.spaces.push(space);
      w.devices.push(device);
      w.members.push({ spaceId: space.id, userId: 'ada', name: 'Ada', grants: {} });
      if (linked) w.connections.push({ id: randomUUID(), spaceId: space.id, kind, label: 'Casa', createdAt: new Date().toISOString(), deviceIds: [device.id] });
      return { space, device };
    },
    /** A hub that has this server as its own, with these devices on it: their ids, and how it calls the shocker of each. */
    hubOf(space, radios = {}, { label = 'Next', online = true } = {}) {
      const hub = { id: randomUUID(), spaceId: space.id, kind: 'openshock', label, server: null, hub: true, createdAt: new Date().toISOString(), deviceIds: Object.keys(radios) };
      w.connections.push(hub);
      w.hubs.set(hub.id, { secret: HUB_PREFIX + 'x'.repeat(43), next: [], online, firmware: online ? '1.6.0' : null });
      for (const [id, radio] of Object.entries(radios)) w.devices.find((d) => d.id === id).radio = radio;
      return hub;
    },
    /** A hub opens its socket with this token. */
    hubCalls(token) {
      for (const [id, hub] of w.hubs) if (hub.secret === token || hub.next.includes(token)) Object.assign(hub, { secret: token, next: hub.next.slice(hub.next.indexOf(token) + 1), online: true, firmware: '1.6.0' }), hubChanged(id);
    },
    /** It went away. */
    hubLeaves(id) {
      w.hubs.get(id).online = false;
      hubChanged(id);
    },
    /** Somebody in a space, with what they may do on each device. Their name is their id with a capital, unless `more` says another. */
    lend: (space, userId, grants = {}, more) => w.members.push({ spaceId: space.id, userId, name: userId[0].toUpperCase() + userId.slice(1), grants, ...more }),
    /** The key of the phone of Ada that can have the hub of a device on its cable, or what `more` makes of it. */
    keyOf(deviceId, more) {
      const key = { id: 'k1', deviceId, userId: 'ada', name: 'Pixel 9', shot: null, widget: false, notice: false, cable: true, createdAt: '2026-01-01T00:00:00.000Z', ...more };
      w.keys.push(key);
      return key;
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
    /** The sockets of the phones and computers that have a hub. */
    cables: new Set(),
  };
  w.reset();

  const checked = (schema, value, where) => {
    const result = schema.safeParse(value);
    if (!result.success) w.violations.push(`${where}: ${result.error.message}`);
    return value;
  };
  /** The socket of the phone or computer that has the hub. The one that opened last counts. */
  const cableOf = (id) => [...w.cables].filter((c) => c.key.deviceId === id).at(-1);
  const waysOf = (id) => {
    const device = w.devices.find((d) => d.id === id);
    return [
      ...(w.keys.some((k) => k.deviceId === id && k.cable) ? [{ way: 'usb', online: device?.usb ?? !!cableOf(id) }] : []),
      ...(accountOf(id) ? [{ way: 'wifi', ...(hubFor(id) ? { online: hubFor(id).online, hub: true } : { online: device?.online ?? null }) }] : []),
    ];
  };
  const accountOf = (id) => w.connections.find((c) => c.deviceIds.includes(id));
  /** The hub that it is on, when that one has this server as its own. */
  const hubFor = (id) => w.hubs.get(accountOf(id)?.id);
  const hubChanged = (id) => w.connections.find((c) => c.id === id)?.deviceIds.forEach(changedOn);
  /** What is said when no way is left. */
  const lostOf = (id) => (hubFor(id) && !waysOf(id).some(({ way }) => way === 'usb') ? HUB_OFFLINE : NOT_CONNECTED);
  /** As its account or its hub says, or else its cable keys. */
  const numberOf = (id) => (hubFor(id) ? w.devices.find((d) => d.id === id).radio?.shocker : null) ?? (accountOf(id) && w.devices.find((d) => d.id === id).shocker) ?? w.keys.find((k) => k.deviceId === id && k.cable)?.shocker ?? null;
  const isLinked = (id) => waysOf(id).length > 0;
  /** The way that this order goes, or null when none is left. */
  const routeOf = (id, { way, failover = true }) => {
    const ways = waysOf(id);
    const there = (one) => ways.some((w) => w.way === one && w.online !== false);
    const first = way ?? (there('usb') ? 'usb' : 'wifi');
    const other = first === 'usb' ? 'wifi' : 'usb';
    return there(first) ? first : failover && there(other) ? other : null;
  };
  const outputOf = (id) => {
    if (!w.outputs.has(id)) w.outputs.set(id, { mode: null, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: null, stopUnconfirmed: false, way: null });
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
  /** How the shocker on the cable of a hub with OpenShock is called. */
  const radioOf = (id) => {
    const key = w.keys.find((k) => k.deviceId === id && k.cable);
    return key?.model && w.devices.find((d) => d.id === id)?.kind === 'openshock' ? { shocker: key.shocker, model: key.model } : null;
  };
  /** From now on, on all its keys, and whoever has the hub is told. */
  const call = (id, { shocker, model }) => {
    for (const key of w.keys.filter((k) => k.deviceId === id && k.cable)) Object.assign(key, { shocker, model });
    if (radioOf(id)) for (const { ws, key } of w.cables) if (key.deviceId === id) ws.send(JSON.stringify(checked(CableRadioSchema, { type: 'radio', ...radioOf(id) }, 'radio')));
  };
  /** What goes down the cable. The real one renews by itself, here each heartbeat does. */
  const order = (id, what) => {
    const cable = cableOf(id);
    if (cable) cable.ws.send(JSON.stringify(checked(CableOrderSchema, { ...what, n: ++cable.n }, 'order')));
  };
  w.order = order;
  function set(id, mode, level, way = null) {
    clearTimeout(ends.get(id));
    if (mode && level > 0 && way === 'usb') order(id, { type: 'pulse', mode, intensity: level, ms: 1000, at: Date.now() });
    else if (outputOf(id).way === 'usb' || !mode) order(id, { type: 'stop' });
    w.outputs.set(id, { mode, requestedLevel: level, acknowledgedLevel: level, lastAckAt: Date.now(), stopUnconfirmed: false, way: mode && way });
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
    if (token.startsWith(GUEST_PREFIX)) {
      const [code] = token.slice(GUEST_PREFIX.length).split('_');
      const invitation = w.invitations.get(code);
      return invitation?.kind === 'guest' && opens(invitation) ? { kind: 'guest', id: idOf(code), expires: Number.MAX_SAFE_INTEGER, invitation } : null;
    }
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
    const grant = owner ? OWNER_GRANT : actor.invitation ? (actor.invitation.devices.includes(id) ? grantOn(actor.invitation, id) : null) : countingOn(memberOf(device.spaceId, actor.id), id);
    if (device.pausedUntil && Date.parse(device.pausedUntil) <= Date.now()) Object.assign(device, { paused: false, pausedUntil: null });
    return grant ? { device, owner, actor, worn: device.worn, grant: owner ? grant : lent(grant, device) } : null;
  }
  const memberOf = (spaceId, userId) => w.members.find((m) => m.spaceId === spaceId && m.userId === userId);
  /** Somebody in every space of an owner. `off` holds them back on all of it, and is in none of their grants. */
  const everywhere = (ownerId, userId) => w.members.filter((m) => m.userId === userId && w.spaces.some((s) => s.id === m.spaceId && s.ownerId === ownerId));
  const countingOn = (m, id) => m?.grants[id] && (m.off ? pausedAs(m.grants[id], true) : m.grants[id]);
  const eachPaused = (all) => {
    const now = all.flatMap((m) => Object.values(m.grants)).filter((grant) => !isOver(grant));
    return now.length > 0 && now.every((grant) => grant.paused);
  };
  /** Before they get a device that is new to them, or one that had ended. */
  const staysOff = (all) => {
    if (all.some((m) => m.off) || eachPaused(all)) for (const m of all) m.off = true;
  };
  const lent = (grant, device) => {
    const warn = strictestWarn(grant.warn, device.warn);
    return { ...grant, ...(device.paused && { paused: true }), ...(warn !== undefined && { warn }) };
  };
  const toldOf = (member, id) => ({ told: !!member?.told?.[id], takes: member?.takes?.[id] ?? null });
  const viewOf = ({ device, owner, grant, actor }) => {
    const space = w.spaces.find((s) => s.id === device.spaceId);
    const { id, name, spaceId, kind } = device;
    const ways = waysOf(id);
    const ownerName = memberOf(spaceId, space.ownerId)?.name ?? null;
    return { id, name, spaceId, kind, owner, grant, ownerName, ...(owner ? { told: false, takes: null } : toldOf(memberOf(spaceId, actor.id), id)), worn: device.worn, warn: device.warn, ownWarn: owner && device.ownWarn, paused: device.paused, pausedUntil: device.pausedUntil, linked: isLinked(id), ways, shocker: owner ? numberOf(id) : null, online: ways.some((o) => o.online) ? true : ways.length && ways.every((o) => o.online === false) ? false : null, lastUse: (owner && w.uses[0]) || null };
  };

  /** `w.invitations` has them by their code, which their id does not say. */
  const idOf = (code) => createHash('sha256').update('id of ' + code).digest('hex');
  const codeOf = (id) => [...w.invitations.keys(), ...w.revoked].find((code) => idOf(code) === id);
  const linkView = (code) => {
    const { kind, name = null, grant, devices, own = {}, unreadable = false } = w.invitations.get(code);
    return { id: idOf(code), code: unreadable ? null : code, kind, name, grant, devices, own };
  };
  /** Whether it still gives something, each device until its own end. */
  const opens = (invitation) => invitation.devices.some((id) => w.devices.some((d) => d.id === id) && !isOver(grantOn(invitation, id)));
  /** A link of this space that nobody took. */
  const linkIn = (spaceId, code) => {
    const link = w.invitations.get(code);
    return link && !link.usedBy && opens(link) && w.devices.some((d) => d.spaceId === spaceId && link.devices.includes(d.id)) ? link : null;
  };
  /**
   * Someone in a space, with what each device allows them. `general` is their general permission and `follows` the devices
   * without one of their own. Who has neither is from before there were two levels.
   */
  const personView = (m) => {
    const owner = w.spaces.find((s) => s.id === m.spaceId).ownerId === m.userId;
    const here = w.devices.filter((d) => d.spaceId === m.spaceId && (owner || m.grants[d.id]));
    return {
      userId: m.userId, name: m.name, kind: owner ? 'owner' : m.userId.startsWith('webhook:') ? 'webhook' : 'member', reachable: w.pushes.some((p) => p.userId === m.userId), grant: owner ? OWNER_GRANT : (m.general ?? null),
      devices: here.map((d) => ({ deviceId: d.id, grant: owner ? OWNER_GRANT : countingOn(m, d.id), own: !owner && !m.follows?.includes(d.id), ...toldOf(m, d.id) })),
    };
  };
  const pausedAs = ({ paused: _, ...grant }, paused) => ({ ...grant, ...(paused && { paused: true }) });
  const heldAs = (grant, before) => ({ ...grant, ...(before?.paused && { paused: true }) });
  const integrationView = ({ id, name, returnsTo, modes, mcp = false, userId, grants }, device, actor) => ({
    id, name, returnsTo, modes, mcp, mine: userId === actor.id, userName: w.members.find((m) => m.userId === userId)?.name ?? null, grant: grants[device],
  });
  function previewOf(code) {
    const invitation = w.invitations.get(code);
    if (!invitation || invitation.kind === 'key' || !opens(invitation)) return fail(404, 'invitation_not_found');
    const devices = w.devices.filter((d) => invitation.devices.includes(d.id));
    const ownerName = w.members.find((m) => m.userId === w.spaces.find((s) => s.id === devices[0].spaceId).ownerId)?.name ?? null;
    return ok(InvitationPreviewSchema, { kind: invitation.kind, ownerName, devices: devices.map((d) => d.name), grant: invitation.grant, own: devices.filter((d) => invitation.own?.[d.id]).map((d) => ({ device: d.name, grant: invitation.own[d.id] })), used: !!invitation.usedBy });
  }
  const fail = (status, error, detail) => ({ status, schema: ErrorBodySchema, body: { error, ...(detail && { detail }) } });
  const ok = (schema, body, status = 200) => ({ status, schema, body });
  const none = { status: 204 };

  function route(method, path, query, body, actor) {
    const [, collection, id, sub, subId, leaf] = path.split('/').map(decodeURIComponent);
    const read = (schema) => {
      const parsed = schema.safeParse(body);
      if (!parsed.success) w.violations.push(`${method} ${path}: ${parsed.error.message}`);
      return parsed.data;
    };
    const key = `${method} ${collection}${id ? '/:id' : ''}${sub ? '/' + sub : ''}${subId ? '/:id' : ''}${leaf ? '/' + leaf : ''}`;
    const access = collection === 'devices' && id ? accessTo(actor, id) : null;
    if (collection === 'devices' && id && !access) return fail(404, 'device_not_found');
    if (actor.kind === 'guest' && (sub === 'keys' || collection === 'invitations' || collection === 'people')) return fail(403, 'member_required');
    const space = collection === 'spaces' && id ? w.spaces.find((s) => s.id === id && s.ownerId === actor.id) : null;
    if (collection === 'spaces' && id && !space) return fail(404, 'space_not_found');
    const owned = /grants|link|history|radio/.test(sub ?? '') || (sub === 'told' && subId) || (method !== 'GET' && !sub);
    // Whose permission is over can neither see it nor have a key, and is only told why when they send.
    const seen = access?.owner || /commands|stop|integrations/.test(sub ?? '') || (!isOver(access?.grant ?? {}) && (access?.grant.view || sub === 'keys'));
    if (access && (owned ? !access.owner : !seen)) return fail(404, 'device_not_found');
    const unconfirmed = (ids) => ids.map(stop).includes(false) && query.get('force') !== 'true';

    switch (key) {
      case 'PATCH me':
        w.general = read(MeChangeSchema).warn;
        for (const d of w.devices.filter((d) => !d.ownWarn)) (d.warn = w.general), changedOn(d.id);
        return route('GET', path, query, undefined, actor);
      case 'GET me': {
        const mine = w.spaces.filter((s) => (actor.invitation ? w.devices.some((d) => d.spaceId === s.id && actor.invitation.devices.includes(d.id)) : memberOf(s.id, actor.id)));
        return ok(MeViewSchema, { actor: { kind: actor.kind, id: actor.id, expires: actor.expires }, spaces: mine, warn: mine.some((s) => s.ownerId === actor.id) ? w.general : null });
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
        return ok(z.array(DeviceViewSchema), w.devices.map((d) => accessTo(actor, d.id)).filter((one) => one?.grant.view && !isOver(one.grant)).map(viewOf));
      case 'GET devices/:id':
        return ok(DeviceViewSchema, viewOf(access));
      case 'POST spaces/:id/devices': {
        const input = read(DeviceSchema.pick({ name: true, kind: true }));
        const device = { id: randomUUID(), spaceId: id, online: null, worn: true, warn: w.general, ownWarn: false, paused: false, pausedUntil: null, ...input };
        w.devices.push(device);
        return ok(DeviceViewSchema, viewOf(accessTo(actor, device.id)), 201);
      }
      case 'PATCH devices/:id':
        if (body.kind && body.kind !== access.device.kind) {
          if (accountOf(id)) return fail(409, 'account_linked');
          if (unconfirmed([id])) return fail(409, 'stop_unconfirmed');
          for (const key of w.keys.filter((k) => k.deviceId === id && k.cable)) w.revoke(key);
        }
        Object.assign(access.device, changed(access.device, body), 'ownWarn' in body && { warn: w.general });
        changedOn(id);
        return ok(DeviceViewSchema, viewOf(access));
      case 'PATCH spaces/:id/worn': {
        const { on, off } = read(WornChangeSchema);
        const all = [...on, ...off].map((one) => w.devices.find((d) => d.id === one && d.spaceId === id));
        if (all.includes(undefined)) return fail(404, 'device_not_found');
        for (const d of all) Object.assign(d, changed(d, { worn: on.includes(d.id) }));
        for (const d of all) changedOn(d.id);
        return ok(z.array(DeviceViewSchema), all.map((d) => viewOf(accessTo(actor, d.id))));
      }
      case 'DELETE devices/:id':
        if (unconfirmed([id])) return fail(409, 'stop_unconfirmed');
        w.devices = w.devices.filter((d) => d.id !== id);
        return none;
      case 'PUT devices/:id/link': {
        const link = read(DeviceLinkSchema);
        const to = w.connections.find((c) => c.id === link.connectionId);
        const radio = radioFrom(link.remoteId);
        if (!to || to.kind !== access.device.kind || w.hubs.has(to.id) !== (radio !== null)) return fail(400, 'invalid_link');
        if (unconfirmed([id])) return fail(409, 'stop_unconfirmed');
        for (const c of w.connections) c.deviceIds = c.deviceIds.filter((d) => d !== id);
        w.connections.find((c) => c.id === link.connectionId).deviceIds.push(id);
        const number = radio?.shocker ?? w.shockers.find((s) => s.remoteId === link.remoteId)?.number ?? null;
        if (radio) access.device.radio = radio;
        else if (access.device.kind === 'pishock') access.device.shocker = number;
        else access.device.radio = number === null ? null : { shocker: number, model: 'caixianlin' };
        // A device is one shocker, whichever way.
        for (const key of w.keys.filter((k) => k.deviceId === id && k.cable && (number === null || k.shocker !== number))) w.revoke(key);
        if (radio) call(id, radio);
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
      case 'PUT devices/:id/grants/:id': {
        const grant = read(GrantSchema);
        const member = memberOf(access.device.spaceId, subId);
        if (!member) return fail(404, 'not_found');
        if (!member.grants[id] || isOver(member.grants[id])) staysOff(everywhere(actor.id, subId));
        // The pause that was read with it is not of this device.
        member.grants[id] = member.off && member.grants[id] && !member.grants[id].paused ? pausedAs(grant, false) : grant;
        member.follows = member.follows?.filter((d) => d !== id);
        changedOn(id);
        return ok(GrantSchema, grant);
      }
      case 'PATCH devices/:id/grants/:id': {
        const { own, paused } = read(GrantChangeSchema);
        const member = memberOf(access.device.spaceId, subId);
        const next = own === false ? member?.general : member?.grants[id];
        if (!next) return fail(404, 'grant_not_found');
        if (!member.grants[id] || isOver(member.grants[id])) staysOff(everywhere(actor.id, subId));
        if (paused === false && member.off)
          for (const m of everywhere(actor.id, subId)) (m.off = false), (m.grants = Object.fromEntries(Object.entries(m.grants).map(([d, one]) => [d, pausedAs(one, true)])));
        const { paused: _, ...rest } = next;
        if (paused ?? member.grants[id]?.paused) rest.paused = true;
        member.grants[id] = rest;
        if (own === false) member.follows = [...new Set([...(member.follows ?? []), id])];
        changedOn(id);
        return ok(GrantSchema, countingOn(member, id));
      }
      case 'PATCH people/:id': {
        const { paused } = read(PauseSchema);
        const all = everywhere(actor.id, id);
        if (id === actor.id) return fail(409, 'owner_membership');
        if (!all.length || id.startsWith('webhook:')) return fail(404, 'member_not_found');
        const lift = !paused && eachPaused(all);
        for (const m of all) {
          m.off = paused;
          if (lift) (m.general &&= pausedAs(m.general, false)), (m.grants = Object.fromEntries(Object.entries(m.grants).map(([d, one]) => [d, pausedAs(one, false)])));
          Object.keys(m.grants).forEach(changedOn);
        }
        return none;
      }
      case 'PUT spaces/:id/members/:id/grant': {
        const grant = read(GrantSchema);
        const member = memberOf(id, subId);
        if (subId === space.ownerId) return fail(409, 'owner_membership');
        if (!member || subId.startsWith('webhook:')) return fail(404, 'member_not_found');
        if (member.general && isOver(member.general)) staysOff(everywhere(actor.id, subId));
        member.general = grant;
        for (const device of member.follows ?? []) (member.grants[device] = heldAs(grant, member.grants[device])), changedOn(device);
        return ok(GrantSchema, grant);
      }
      case 'GET spaces/:id/people':
        return ok(z.array(PersonViewSchema), w.members.filter((m) => m.spaceId === id).map(personView));
      case 'GET spaces/:id/invitations':
        return ok(z.array(InvitationViewSchema), [...w.invitations.keys()].filter((link) => linkIn(id, link)).map(linkView).reverse());
      case 'POST spaces/:id/invitations': {
        const invitation = read(InvitationSchema);
        if (!invitation?.devices.every((d) => w.devices.some((one) => one.id === d && one.spaceId === id))) return fail(400, 'invalid_devices');
        if ([invitation.grant, ...Object.values(invitation.own ?? {})].some(isOver)) return fail(400, 'expired');
        const link = invitationCode(randomUUID().replaceAll('-', '').slice(0, 12));
        w.invitations.set(link, invitation);
        return ok(InvitationViewSchema, linkView(link), 201);
      }
      case 'PUT spaces/:id/invitations/:id': {
        const invitation = linkIn(id, codeOf(subId));
        if (!invitation) return fail(404, 'invitation_not_found');
        const { grant, own } = read(InvitationChangeSchema);
        if ([[grant, invitation.grant], ...Object.entries(own ?? {}).map(([d, one]) => [one, grantOn(invitation, d)])].some(([next, before]) => isOver(next) && next.expiresAt !== before.expiresAt)) return fail(400, 'expired');
        Object.assign(invitation, { grant, own });
        invitation.devices.forEach(changedOn);
        return ok(InvitationViewSchema, linkView(codeOf(subId)));
      }
      case 'PATCH spaces/:id/invitations/:id': {
        const invitation = linkIn(id, codeOf(subId));
        if (!invitation) return fail(404, 'invitation_not_found');
        const { paused } = read(PauseSchema);
        invitation.grant = pausedAs(invitation.grant, paused);
        if (invitation.own) invitation.own = Object.fromEntries(Object.entries(invitation.own).map(([device, one]) => [device, pausedAs(one, paused)]));
        invitation.devices.forEach(changedOn);
        return ok(InvitationViewSchema, linkView(codeOf(subId)));
      }
      case 'POST invitations/:id/accept': {
        const invitation = w.invitations.get(id);
        if (invitation?.kind !== 'member' || !opens(invitation)) return fail(404, 'invitation_not_found');
        const { spaceId } = w.devices.find((d) => d.id === invitation.devices[0]);
        if (w.spaces.find((s) => s.id === spaceId).ownerId === actor.id) return fail(409, 'own_invitation');
        if (invitation.usedBy && (invitation.usedBy !== actor.id || !memberOf(spaceId, actor.id))) return fail(410, 'invitation_used');
        if (!invitation.usedBy) {
          const { devices, own = {}, grant } = invitation;
          w.members.push({ spaceId, userId: actor.id, name: invitation.name ?? null, general: grant, follows: devices.filter((d) => !own[d]), grants: Object.fromEntries(devices.map((d) => [d, grantOn(invitation, d)])) });
        }
        invitation.usedBy = actor.id;
        return ok(InvitationAcceptedSchema, { deviceIds: invitation.devices });
      }
      case 'DELETE spaces/:id/members/:id':
        if (subId === space.ownerId) return fail(409, 'owner_membership');
        if (!memberOf(id, subId)) return fail(404, 'not_found');
        w.members = w.members.filter((m) => m !== memberOf(id, subId));
        return none;
      case 'DELETE spaces/:id/invitations/:id': {
        const code = codeOf(subId);
        if (w.invitations.get(code)?.usedBy) return fail(409, 'invitation_used');
        if (w.invitations.delete(code)) w.revoked.push(code);
        // Once more does no harm.
        return w.revoked.includes(code) ? none : fail(404, 'not_found');
      }
      case 'PATCH spaces/:id/members/:id': {
        const member = memberOf(id, subId);
        if (!member) return fail(404, 'not_found');
        member.name = body.name;
        return ok(z.any(), { spaceId: id, userId: subId, name: body.name });
      }
      case 'GET spaces/:id/connections':
        return ok(z.array(ConnectionViewSchema), w.connections.filter((c) => c.spaceId === id).map(({ spaceId: _, ...c }) => c));
      case 'POST spaces/:id/connections': {
        const { label, account } = read(ConnectionInputSchema);
        checked(AccountSchema, account, 'account');
        if (account.server && w.noServer) return fail(502, 'provider_error', 'OpenShock is not at this address');
        const view = { id: randomUUID(), kind: account.kind, label, server: account.server ?? null, hub: false, createdAt: new Date().toISOString(), deviceIds: [] };
        w.connections.push({ ...view, spaceId: id });
        return ok(ConnectionViewSchema, view, 201);
      }
      case 'PUT spaces/:id/hubs/:id': {
        if (!z.uuid().safeParse(subId).success) return fail(400, 'invalid_id');
        const { name } = read(HubInputSchema);
        const known = w.connections.find((c) => c.id === subId);
        if (known && (known.spaceId !== id || !w.hubs.has(subId))) return fail(404, 'not_found');
        const hub = known ?? { id: subId, spaceId: id, kind: 'openshock', server: null, hub: true, createdAt: new Date().toISOString(), deviceIds: [] };
        hub.label = name;
        if (!known) w.connections.push(hub);
        const secret = HUB_PREFIX + (randomUUID() + randomUUID()).replaceAll('-', '').slice(0, 43);
        // The one before is good until the hub comes with this.
        const before = w.hubs.get(subId);
        w.hubs.set(subId, before ? { ...before, next: [...before.next, secret] } : { secret, next: [], online: false, firmware: null });
        const { spaceId: _, ...view } = hub;
        return ok(HubCreatedSchema, { ...view, secret });
      }
      case 'GET spaces/:id/hubs/:id': {
        const hub = w.connections.some((c) => c.id === subId && c.spaceId === id) && w.hubs.get(subId);
        return hub ? ok(HubViewSchema, { online: hub.online, firmware: hub.firmware, pending: hub.next.length > 0 || hub.firmware === null }) : fail(404, 'not_found');
      }
      case 'DELETE spaces/:id/connections/:id': {
        const connection = w.connections.find((c) => c.id === subId);
        if (!connection) return fail(404, 'not_found');
        if (unconfirmed(connection.deviceIds)) return fail(409, 'stop_unconfirmed');
        w.connections = w.connections.filter((c) => c.id !== subId);
        w.hubs.delete(subId);
        connection.deviceIds.forEach(broadcast);
        return none;
      }
      case 'GET spaces/:id/connections/:id/shockers':
        if (!w.connections.some((c) => c.id === subId) || w.hubs.has(subId)) return fail(404, 'not_found');
        return w.providerError ? fail(502, 'provider_error', w.providerError) : ok(z.array(ShockerOptionSchema), w.shockers);
      case 'POST devices/:id/commands': {
        const command = read(CommandSchema);
        const check = checkCommand(access, command, Date.now(), null);
        if (!check.allowed) return fail(check.reason === 'not_worn' ? 409 : 403, check.reason);
        const way = routeOf(id, command);
        if (isLinked(id) && !way) return fail(502, 'send_failed', lostOf(id));
        set(id, check.clamped.mode, check.clamped.intensity, way);
        ends.set(id, setTimeout(() => set(id, null, 0), check.clamped.durationMs));
        return ok(StateFrameSchema, frameOf(id, actor));
      }
      case 'POST devices/:id/keys': {
        const { id: chosen = randomUUID(), name, shot = null, widget = false, notice, cable } = read(DeviceKeyInputSchema);
        if (shot && !access.owner) {
          const { grant } = access;
          if (![shot.mode, ...(shot.otherModes ?? [])].every((mode) => grant[mode])) return fail(403, 'mode_denied');
          if (shot.intensity > grant.maxIntensity) return fail(403, 'intensity_exceeded');
          if (shot.durationMs > longestMs(grant)) return fail(403, 'duration_exceeded');
        }
        if ((notice || cable) && !access.owner) return fail(403, 'owner_required');
        if (w.keys.some((k) => k.id === chosen)) return fail(409, 'key_exists');
        const linked = accountOf(id) && (access.device.shocker ?? access.device.radio?.shocker ?? null);
        // A PiShock account can always tell, also of a share, and then it is the one that was said.
        if (cable && accountOf(id) && access.device.kind === 'openshock' && linked === null) return fail(409, 'unknown_shocker');
        if (cable && typeof linked === 'number' && linked !== cable.shocker) return fail(409, 'other_shocker');
        if (cable) for (const key of w.keys.filter((k) => k.deviceId === id && k.cable && k.shocker !== undefined && k.shocker !== cable.shocker)) w.revoke(key);
        const secret = 'ck_' + randomUUID().replaceAll('-', '').padEnd(43, 'x');
        const key = { id: chosen, deviceId: id, userId: actor.id, name, shot, widget, notice: !!notice, cable: !!cable, createdAt: new Date().toISOString() };
        if (notice) w.keys = w.keys.filter((k) => k.deviceId !== id || k.push !== notice.push);
        w.keys.push({ ...key, secret, push: notice?.push, shocker: cable?.shocker, model: cable?.model });
        // The hub says of which kind it is.
        if (cable) call(id, hubFor(id) ? access.device.radio : cable);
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
      case 'PATCH devices/:id/integrations/:id/grant': {
        const integration = w.integrations.find((i) => i.id === subId);
        integration.grants[id] = pausedAs(integration.grants[id], read(PauseSchema).paused);
        return ok(IntegrationViewSchema, integrationView(integration, id, actor));
      }
      case 'DELETE devices/:id/integrations/:id':
        w.integrations = w.integrations.filter((i) => i.id !== subId);
        return none;
      case 'PUT devices/:id/told/:id':
      case 'DELETE devices/:id/told/:id': {
        const member = memberOf(access.device.spaceId, subId);
        if (!member?.grants[id]) return fail(404, 'not_found');
        member.told = { ...member.told, [id]: method === 'PUT' };
        if (member.takes?.[id] === false) member.takes = { ...member.takes, [id]: undefined };
        changedOn(id);
        return none;
      }
      case 'PUT devices/:id/told': {
        const member = memberOf(access.device.spaceId, actor.id);
        if (!member?.told?.[id]) return fail(404, 'not_found');
        member.takes = { ...member.takes, [id]: read(ToldAnswerSchema).takes };
        changedOn(id);
        return none;
      }
      case 'PUT push':
        w.pushes = [...w.pushes.filter((p) => p.endpoint !== body.endpoint), { ...read(PushSubscriptionSchema), userId: actor.id }];
        return none;
      case 'DELETE push':
        w.pushes = w.pushes.filter((p) => p.endpoint !== body.endpoint || p.userId !== actor.id);
        return none;
      case 'GET push-key':
        return ok(PushKeyViewSchema, { publicKey: 'BPush---' });
      case 'GET devices/:id/keys':
        return ok(z.array(DeviceKeyViewSchema), w.keys.filter((k) => k.deviceId === id && (access.owner || k.userId === actor.id)).map(({ secret: _, shocker: __, model: ___, push: ____, ...k }) => k));
      case 'GET devices/:id/radio':
        return ok(RadioViewSchema, { radio: accountOf(id) ? access.device.radio || null : radioOf(id) });
      case 'PUT devices/:id/radio': {
        const radio = read(RadioSchema);
        const hub = hubFor(id);
        if (accountOf(id) && !hub) return fail(409, 'account_linked');
        if (access.device.kind !== 'openshock' || !(hub || w.keys.some((k) => k.deviceId === id && k.cable))) return fail(409, 'no_cable');
        if (hub && !radioFrom(radioId(radio))) return fail(400, 'invalid_body');
        if (hub) access.device.radio = radio;
        call(id, radio);
        changedOn(id);
        return ok(RadioViewSchema, { radio });
      }
      case 'POST devices/:id/keys/:id/secret': {
        const key = w.keys.find((k) => k.id === subId && k.deviceId === id && k.userId === actor.id && k.cable);
        if (!key) return fail(404, 'key_not_found');
        key.secret = 'ck_' + randomUUID().replaceAll('-', '').padEnd(43, 'x');
        for (const cable of [...w.cables]) if (cable.key.id === key.id) w.cables.delete(cable), cable.ws.close(1000, 'Another secret'), changedOn(id);
        const { shocker: _, model: __, push: ___, ...view } = key;
        return ok(DeviceKeyCreatedSchema, view);
      }
      case 'DELETE devices/:id/keys/:id': {
        const key = w.keys.find((k) => k.id === subId && k.deviceId === id && (access.owner || k.userId === actor.id));
        if (!key) return fail(404, 'key_not_found');
        w.revoke(key);
        return none;
      }
      case 'POST devices/:id/stop':
        return stop(id) ? ok(StateFrameSchema, frameOf(id, actor)) : fail(502, 'stop_failed', w.stopRefused);
    }
    w.violations.push(`No such route: ${key}`);
    return fail(404, 'not_found');
  }

  /** The key is not good any more, and neither is the socket that it opened. */
  w.revoke = (key) => {
    w.keys = w.keys.filter((k) => k !== key);
    for (const cable of [...w.cables]) if (cable.key.id === key.id) w.cables.delete(cable), cable.ws.close(CLOSE_DENIED);
    if (key.cable) changedOn(key.deviceId);
  };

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
      const token = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
      // The key of a cable reads its device.
      if (token.startsWith('ck_')) {
        const key = w.keys.find((k) => k.secret === token);
        const mine = key && url.pathname === `/api/v1/devices/${key.deviceId}` && req.method === 'GET';
        return json(mine ? ok(DeviceViewSchema, viewOf(accessTo({ kind: 'member', id: key.userId }, key.deviceId))) : fail(key ? 403 : 401, 'unauthorized'));
      }
      const actor = actorOf(token);
      if (!actor) return json(fail(401, 'unauthorized'));
      try {
        return json(route(req.method, url.pathname.slice(7), url.searchParams, entry.body, actor));
      } catch (error) {
        w.violations.push(`${req.method} ${url.pathname}: ${error.stack}`);
        return json(fail(500, 'internal_error'));
      }
    }
    if (w.hangs?.test(url.pathname)) return;
    // Assets, with the single-page fallback of the real deployment.
    if (url.pathname === '/news.json' && w.news) return res.end(JSON.stringify(w.news));
    const asset = new URL('.' + url.pathname, w.dist);
    const file = url.pathname !== '/' && existsSync(asset) ? asset : new URL('index.html', w.dist);
    res.writeHead(200, { 'content-type': TYPES[extname(file.pathname)] });
    if (extname(file.pathname) !== '.html') return res.end(readFileSync(file));
    const html = readFileSync(file, 'utf8').replace('<html', w.contact ? `<html data-contact="${w.contact}"` : '<html');
    res.end(!w.nightly ? html : html.replace('<html', '<html data-channel="nightly"').replace(/(<link rel="(?:manifest|icon|apple-touch-icon)" href=")/g, '$1/nightly'));
  });

  const sockets = new WebSocketServer({ noServer: true, handleProtocols: (offered) => (offered.has(SOCKET_PROTOCOL) ? SOCKET_PROTOCOL : false) });
  /** A phone or a computer that has the hub ready. It answers each order. */
  const plugIn = (req, socket, head, secret) => {
    const id = req.url.split('/')[4];
    const key = w.keys.find((k) => k.secret === secret && k.cable && k.deviceId === id);
    w.requests.push({ at: Date.now(), method: 'CABLE', path: req.url, url: req.url, status: key ? 101 : 401 });
    if (!key) return socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
    sockets.handleUpgrade(req, socket, head, (ws) => {
      const cable = { ws, key, n: 0 };
      // One for each key. Those of other keys stay, and the one that opened last counts.
      for (const before of [...w.cables]) if (before.key.id === key.id) w.cables.delete(before), before.ws.close(1000, 'Another one opened');
      w.cables.add(cable);
      ws.on('message', (data) => w.answers.push(checked(CableAnswerSchema, JSON.parse(data.toString()), 'answer')));
      ws.on('close', () => w.cables.delete(cable) && changedOn(id));
      ws.send(JSON.stringify(checked(CableClockSchema, { type: 'clock', at: Date.now() }, 'clock')));
      if (radioOf(id)) ws.send(JSON.stringify(checked(CableRadioSchema, { type: 'radio', ...radioOf(id) }, 'radio')));
      ws.send(JSON.stringify({ type: 'access' }));
      changedOn(id);
    });
  };
  server.on('upgrade', (req, socket, head) => {
    const bearer = req.headers['sec-websocket-protocol']?.split(', ').find((p) => p.startsWith(BEARER_PROTOCOL))?.slice(BEARER_PROTOCOL.length);
    if (req.url.endsWith('/cable')) return plugIn(req, socket, head, bearer);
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
        if (message.data.type === 'auth') return (s.actor = actorOf(message.data.token)) ?? ws.close(CLOSE_EXPIRED);
        if (s.actor.expires <= Date.now()) return ws.close(CLOSE_EXPIRED);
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
        const way = routeOf(device, message.data);
        const check = access && checkCommand(access, { mode, intensity: level, durationMs: 1000 }, Date.now(), null);
        if (!check?.allowed) return (s.mustLift = true), send(s, { type: 'error', error: check?.reason ?? 'device_not_found' });
        if (!access.owner && frameOf(device, s.actor).busy) return (s.mustLift = true), send(s, { type: 'error', error: 'busy' });
        if (isLinked(device) && !way) return (s.mustLift = true), lift(), send(s, { type: 'error', error: 'send_failed', detail: lostOf(device) });
        for (const other of w.sockets) if (other !== s && other.device === device && other.holding) other.mustLift = true, other.holding = false, clearTimeout(other.silence);
        // A tap with a time of its own ends by itself, and the messages that still come are refused.
        if (!s.holding && forMs !== undefined) s.over = setTimeout(() => ((s.mustLift = true), lift()), forMs);
        s.holding = true;
        clearTimeout(s.silence);
        s.silence = setTimeout(lift, HEARTBEAT_MS);
        set(device, mode, check.clamped.intensity, way);
      });
    });
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  w.close = () => {
    w.drop();
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  w.origin = `http://127.0.0.1:${server.address().port}`;
  return w;
}
