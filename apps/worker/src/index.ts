import { Hono } from 'hono';
import { channelOf, version } from './version';

export const app = new Hono();

app.get('/healthz', (c) => c.json({ ok: true, name: 'concurrent', version, channel: channelOf(version) }));

export default app;
