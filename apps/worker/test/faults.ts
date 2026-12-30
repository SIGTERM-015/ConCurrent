import worker, { AccountBudget as CountBase, DeviceSession as Base, HubSession as HubBase } from '../src/index';
// The real Worker, plus a way to slow down or fail the database and storage of a device session, or restart it. Also of the
// object of a hub: `hubDelay` slows down how it opens a socket, `lookFail` fails when it is asked whether its hub is there, and
// `tellFail` when it tells the devices. `tokenDelay` holds back the answer when it reads the token, and `tokenFail` fails it. `endFail` fails when
// it is told that its token ended. `countDelay` and `countFail` are for whoever counts the requests of an account.
const p = ((globalThis as any).__faults ??= { dbDelay: 0, dbFail: 0, putFail: 0, hubDelay: 0, lookFail: 0, tellFail: 0, tokenDelay: 0, tokenFail: 0, endFail: 0, countDelay: 0, countFail: false, arrivals: [] as any[] });
const gate = async (sql: string) => {
  if (p.dbDelay) await new Promise((r) => setTimeout(r, p.dbDelay));
  if (p.dbFail > 0 && !sql.includes('audit_log')) {
    p.dbFail--;
    throw new Error('D1_ERROR: injected');
  }
};
const wrap = (db: any) => ({
  prepare(sql: string) {
    const st = (s: any): any => ({
      raw: s,
      bind: (...a: any[]) => st(s.bind(...a)),
      first: async (...a: any[]) => (await gate(sql), s.first(...a)),
      all: async () => (await gate(sql), s.all()),
      run: async () => (await gate(sql), s.run()),
    });
    return st(db.prepare(sql));
  },
  batch: (statements: any[]) => db.batch(statements.map((s) => s.raw)),
});
export class DeviceSession extends Base {
  constructor(ctx: any, env: any) {
    super(ctx, { ...env, DB: wrap(env.DB) });
    const put = ctx.storage.put.bind(ctx.storage);
    ctx.storage.put = async (...a: any[]) => {
      if (p.putFail > 0) {
        p.putFail--;
        throw new Error('storage: injected');
      }
      return put(...a);
    };
  }
  async command(client: any, command: any) {
    p.arrivals.push({ at: Date.now(), mode: command.mode });
    return super.command(client, command);
  }
  /** Another number after a restart, and after it slept. */
  born = Math.random();
  instance() {
    return this.born;
  }
  /** What the release before kept of a link: its code as its id, and nothing else. */
  async asBefore(code: string) {
    const { ctx } = this as any;
    for (const ws of ctx.getWebSockets('live')) {
      const { actor, ...rest } = ws.deserializeAttachment();
      const { hash: _, ...plain } = actor;
      ws.serializeAttachment({ ...rest, actor: { ...plain, id: code } });
    }
    const kept = (...words: string[]) => new Map(words.map((word) => [word + 'guest:' + code, { count: 5, at: Date.now() }]));
    await Promise.all([ctx.storage.put('warned', new Map([['guest:' + code, Date.now()]])), ctx.storage.put('idle', kept('stop ', 'look ')), ctx.storage.put('rows', kept(''))]);
  }
  /** All that is kept of the device outside of D1, as text. */
  async kept() {
    const { ctx } = this as any;
    const plain = (_: string, value: unknown) => (value instanceof Map ? [...value] : value);
    return JSON.stringify([[...(await ctx.storage.list())], ctx.getWebSockets().map((ws: WebSocket) => ws.deserializeAttachment())], plain);
  }
  crash() {
    (this as any).ctx.abort('injected restart');
  }
}
export class HubSession extends HubBase {
  constructor(ctx: any, env: any) {
    const prepare = (sql: string) => {
      if (p.tellFail > 0 && sql.includes('FROM device_connections')) {
        p.tellFail--;
        throw new Error('D1_ERROR: injected');
      }
      if (!sql.includes('SELECT tokenHash')) return env.DB.prepare(sql);
      const first = async (id: string) => {
        if (p.tokenFail > 0) {
          p.tokenFail--;
          throw new Error('D1_ERROR: injected');
        }
        const token = await env.DB.prepare(sql).bind(id).first('tokenHash');
        if (p.tokenDelay) await new Promise((r) => setTimeout(r, p.tokenDelay));
        return token;
      };
      return { bind: (id: string) => ({ first: () => first(id) }) };
    };
    super(ctx, { ...env, DB: { prepare } });
  }
  async fetch(req: Request) {
    if (p.hubDelay) await new Promise((r) => setTimeout(r, p.hubDelay));
    return super.fetch(req);
  }
  async online() {
    if (p.lookFail > 0) {
      p.lookFail--;
      throw new Error('injected');
    }
    return super.online();
  }
  async end() {
    if (p.endFail > 0) {
      p.endFail--;
      throw new Error('injected');
    }
    return super.end();
  }
  /** What is kept of the hub, and in how long it is asked again whether it is there. */
  async kept() {
    const { storage } = (this as any).ctx;
    const alarm = await storage.getAlarm();
    return { keys: [...(await storage.list()).keys()], alarm: alarm && alarm - Date.now() };
  }
  crash() {
    (this as any).ctx.abort('injected restart');
  }
}
export class AccountBudget extends CountBase {
  async spend(...a: [string, number, boolean]) {
    if (p.countDelay) await new Promise((r) => setTimeout(r, p.countDelay));
    if (p.countFail) throw new Error('injected');
    return super.spend(...a) as any;
  }
}
export default {
  scheduled: (worker as any).scheduled,
  async fetch(req: Request, env: any, ctx: any) {
    const url = new URL(req.url);
    if (url.pathname !== '/__faults') return (worker as any).fetch(req, env, ctx);
    const { set, crash, instance, asBefore, order, kept, hub, hubCrash } = (await req.json()) as any;
    if (set) Object.assign(p, set);
    const of = (id: string) => env.SESSIONS.get(env.SESSIONS.idFromName(id));
    if (crash) await of(crash).crash().catch(() => {});
    if (asBefore) await of(asBefore.device).asBefore(asBefore.code);
    // An order as a Worker hands it to the session of its device.
    if (order) return Response.json(await of(order.client.device).command(order.client, order.command));
    const hubOf = (id: string) => env.HUBS.get(env.HUBS.idFromName(id));
    if (hubCrash) await hubOf(hubCrash).crash().catch(() => {});
    return Response.json({ arrivals: p.arrivals, instance: instance && (await of(instance).instance()), kept: kept && (await of(kept).kept()), hub: hub && (await hubOf(hub).kept()) });
  },
};
