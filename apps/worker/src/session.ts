import { DurableObject } from 'cloudflare:workers';
import { checkCommand, CommandSchema, effectiveLevel, HEARTBEAT_MS, type Command } from '@concurrent/core';
import { access, canView, type Access, type Env } from './access';
import type { Actor } from './auth';
import { LiveMessage } from './contracts';
import { connectedDriver } from './connections';
import type { DeviceDriver } from '@concurrent/core';
import { FakeDriver } from './fake-driver';

type Client = { device: string; actor: Actor; socket: string | null; requiresRelease?: boolean };
type Session = {
  requestedLevel: number;
  acknowledgedLevel: number;
  lastAckAt: number | null;
  lastCommandAt: number | null;
  lastHeartbeatAt: number | null;
  deadline: number | null;
  holdStartedAt: number | null;
  socket: string | null;
  renewAt?: number;
  mode?: 'vibrate' | 'sound' | 'shock';
};
const idle: Session = {
  requestedLevel: 0,
  acknowledgedLevel: 0,
  lastAckAt: null,
  lastCommandAt: null,
  lastHeartbeatAt: null,
  deadline: null,
  holdStartedAt: null,
  socket: null,
};

export class DeviceSession extends DurableObject<Env> {
  private simulator = new FakeDriver();
  private hardware: DeviceDriver | null = null;

  private async save(s: Session) {
    await this.ctx.storage.transaction(async (tx) => {
      await tx.put('state', s);
      if (s.deadline === null) await tx.deleteAlarm();
      else await tx.setAlarm(Math.min(s.deadline, s.renewAt ?? Infinity));
    });
  }
  private async stop(s: Session, now: number, hardwareStopped = false): Promise<Session> {
    await this.simulator.stop();
    if (!hardwareStopped) await this.hardware?.stop().catch(() => undefined);
    // Discard heartbeats already in flight from the interrupted hold.
    if (s.socket !== null) {
      for (const ws of this.ctx.getWebSockets()) {
        const client: Client = ws.deserializeAttachment();
        if (client.socket === s.socket) ws.serializeAttachment({ ...client, requiresRelease: true });
      }
    }
    const next = { ...idle, lastAckAt: now, lastCommandAt: s.lastCommandAt };
    await this.save(next);
    return next;
  }
  private async current(): Promise<Session> {
    const s = (await this.ctx.storage.get<Session>('state')) ?? { ...idle };
    const now = Date.now();
    if (s.deadline !== null && (now >= s.deadline || (s.socket !== null && effectiveLevel(s, now) === 0)))
      return this.stop(s, now);
    return s;
  }
  private state(s: Session) {
    return {
      type: 'state',
      simulated: this.hardware === null,
      requestedLevel: s.requestedLevel,
      acknowledgedLevel: s.acknowledgedLevel,
      lastAckAt: s.lastAckAt,
    };
  }
  private async broadcast(s: Session) {
    const data = JSON.stringify(this.state(s));
    for (const ws of this.ctx.getWebSockets()) {
      const client: Client = ws.deserializeAttachment();
      try {
        if (canView(await access(this.env.DB, client.actor, client.device))) ws.send(data);
        else ws.close(1008, 'Access ended');
      } catch {
        ws.close(1011, 'State unavailable');
      }
    }
  }
  private async log(client: Client, permission: Access, cmd: Command, outcome: string) {
    await this.env.DB.prepare(
      'INSERT INTO audit_log(at,spaceId,deviceId,actor,command,outcome) VALUES (?,?,?,?,?,?)',
    )
      .bind(
        Date.now(),
        permission.spaceId,
        client.device,
        client.actor.kind + ':' + client.actor.id,
        JSON.stringify(cmd),
        outcome,
      )
      .run();
  }
  private async command(client: Client, permission: Access, cmd: Command, renewal = false) {
    const hardware = await connectedDriver(this.env, client.device);
    this.hardware = hardware;
    const s = await this.current();
    const now = Date.now();
    const continuing = client.socket !== null && s.socket === client.socket;
    if (renewal && !continuing) {
      await this.broadcast(s);
      return Response.json(this.state(s));
    }
    const result = checkCommand(
      permission.grant,
      cmd,
      now,
      continuing ? null : s.lastCommandAt,
      permission.owner,
    );
    if (!result.allowed) {
      await this.log(client, permission, cmd, result.reason);
      return Response.json({ error: result.reason }, { status: 403 });
    }
    const applied = result.clamped;
    let next: Session;
    const driver: DeviceDriver = hardware ?? this.simulator;
    if (hardware && applied.mode === 'stop') {
      const stopped = await hardware.stop();
      await this.stop(s, now, true);
      await this.log(client, permission, applied, stopped.ok ? 'stop_requested' : 'stop_failed');
      return stopped.ok
        ? Response.json({ type: 'stop_requested', simulated: false })
        : Response.json({ error: 'stop_failed' }, { status: 502 });
    }
    if (applied.mode === 'stop' || applied.intensity === 0 || applied.durationMs === 0) {
      next = await this.stop(s, now);
    } else {
      const start = continuing ? s.holdStartedAt! : now;
      const deadline = Math.min(
        start + applied.durationMs,
        client.actor.expires,
        permission.grant.expiresAt ? Date.parse(permission.grant.expiresAt) : Infinity,
        client.socket ? (renewal ? s.lastHeartbeatAt! : now) + HEARTBEAT_MS : Infinity,
      );
      if (deadline <= now) next = await this.stop(s, now);
      else {
        const due = !continuing || now >= (s.renewAt ?? 0);
        const sliceMs = permission.kind === 'pishock' ? 1000 : 400;
        const durationMs = client.socket ? Math.min(sliceMs, deadline - now) : applied.durationMs;
        if (due) {
          const sent = await driver
            .send({ mode: applied.mode, intensity: applied.intensity, durationMs })
            .catch(() => ({ ok: false }));
          if (!sent.ok) {
            await this.broadcast(await this.stop({ ...s, socket: client.socket }, now));
            await this.log(client, permission, applied, 'send_failed');
            return Response.json({ error: 'send_failed' }, { status: 502 });
          }
        }
        next = {
          requestedLevel: applied.intensity,
          acknowledgedLevel: due ? applied.intensity : s.acknowledgedLevel,
          lastAckAt: due ? now : s.lastAckAt,
          lastCommandAt: continuing ? s.lastCommandAt : now,
          lastHeartbeatAt: client.socket ? (renewal ? s.lastHeartbeatAt : now) : null,
          holdStartedAt: client.socket ? start : null,
          socket: client.socket,
          deadline,
          renewAt: client.socket ? (due ? now + durationMs : s.renewAt) : undefined,
          mode: applied.mode,
        };
        await this.save(next);
      }
    }
    if (!renewal) await this.log(client, permission, applied, hardware ? 'sent' : 'simulated');
    if (!renewal || next.socket === null) await this.broadcast(next);
    return Response.json(this.state(next));
  }

  async fetch(req: Request): Promise<Response> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const client: Client = JSON.parse(req.headers.get('x-session-client')!);
      const permission = await access(this.env.DB, client.actor, client.device);
      if (!permission) return Response.json({ error: 'device_not_found' }, { status: 404 });
      if (req.method === 'POST') {
        const cmd = CommandSchema.safeParse(await req.json());
        if (!cmd.success) return Response.json({ error: 'invalid_body' }, { status: 400 });
        return this.command(client, permission, cmd.data);
      }
      if (!canView(permission)) return Response.json({ error: 'view_required' }, { status: 403 });
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
        return Response.json({ error: 'websocket_required' }, { status: 426 });
      const pair = new WebSocketPair();
      const ws = pair[1];
      this.ctx.acceptWebSocket(ws);
      ws.serializeAttachment({ ...client, socket: crypto.randomUUID() });
      ws.send(JSON.stringify(this.state(await this.current())));
      const headers = req.headers.has('Sec-WebSocket-Protocol')
        ? { 'Sec-WebSocket-Protocol': req.headers.get('Sec-WebSocket-Protocol')! }
        : undefined;
      return new Response(null, { status: 101, webSocket: pair[0], headers });
    });
  }
  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    await this.ctx.blockConcurrencyWhile(async () => {
      let raw: unknown;
      try {
        if (typeof data === 'string' && data.length <= 512) raw = JSON.parse(data);
      } catch {
        /* Invalid frame. */
      }
      const msg = LiveMessage.safeParse(raw);
      if (!msg.success) {
        ws.close(1008, 'Invalid message');
        return;
      }
      await this.current();
      const client: Client = ws.deserializeAttachment();
      const permission = await access(this.env.DB, client.actor, client.device);
      if (!canView(permission)) {
        ws.close(1008, 'Access ended');
        return;
      }
      if (client.requiresRelease && msg.data.type === 'hold' && msg.data.level > 0) {
        ws.send(JSON.stringify({ error: 'release_required' }));
        return;
      }
      const cmd: Command =
        msg.data.type === 'release' || !msg.data.level
          ? { mode: 'stop' }
          : { mode: msg.data.mode, intensity: msg.data.level, durationMs: Number.MAX_SAFE_INTEGER };
      const res = await this.command(client, permission, cmd);
      if (cmd.mode === 'stop' && res.ok) ws.serializeAttachment({ ...client, requiresRelease: false });
      if (!res.ok) ws.send(JSON.stringify(await res.json()));
    });
  }
  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    await this.ctx.blockConcurrencyWhile(async () => {
      const client: Client = ws.deserializeAttachment();
      const s = await this.current();
      if (client.socket === s.socket && s.socket !== null)
        await this.broadcast(await this.stop(s, Date.now()));
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CLOSING)
        ws.close(code === 1006 ? 1000 : code, reason);
    });
  }
  async alarm() {
    await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.current();
      if (state.renewAt === undefined || state.socket === null || state.renewAt > Date.now()) {
        await this.broadcast(state);
        return;
      }
      const client = this.ctx
        .getWebSockets()
        .map((ws) => ws.deserializeAttachment() as Client)
        .find((client) => client.socket === state.socket);
      const permission = client && (await access(this.env.DB, client.actor, client.device));
      if (client && permission && canView(permission)) {
        const response = await this.command(
          client,
          permission,
          {
            mode: state.mode ?? 'vibrate',
            intensity: state.requestedLevel,
            durationMs: Number.MAX_SAFE_INTEGER,
          },
          true,
        );
        if (response.ok || response.status === 502) return;
      }
      await this.broadcast(await this.stop(state, Date.now()));
    });
  }
}
