import { Hono } from 'hono';
import { channelOf } from './version';

export type Env = { VERSION: string };

export const app = new Hono<{ Bindings: Env }>();

app.get('/healthz', (c) =>
  c.json({ ok: true, name: 'concurrent', version: c.env.VERSION, channel: channelOf(c.env.VERSION) }),
);

export default app;
