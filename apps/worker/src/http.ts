import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';
import type { AppEnv } from './access';
import type { Reply } from './session';

export async function body<T>(c: Context<AppEnv>, schema: z.ZodType<T>): Promise<T> {
  const result = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!result.success) throw new HTTPException(400, { message: 'invalid_body' });
  return result.data;
}
/** Refuses with a 404 when a change found nothing to change. */
export function changed(result: D1Result) {
  if (!result.meta.changes) throw new HTTPException(404, { message: 'not_found' });
}
const STATUS: Record<string, 400 | 404 | 409 | 502 | 503> = {
  duration_too_short: 400,
  device_not_found: 404,
  busy: 409,
  not_worn: 409,
  cancelled: 409,
  send_failed: 502,
  stop_failed: 502,
  credentials_unavailable: 503,
  state_unavailable: 503,
};
export function reply(c: Context<AppEnv>, result: Reply, extra: object = {}) {
  if (result.ok) return c.json({ ...extra, ...result.state });
  const { ok: _, ...failure } = result;
  return c.json({ ...extra, ...failure }, STATUS[result.error] ?? 403);
}
