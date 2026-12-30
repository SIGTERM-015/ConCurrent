import type { Env } from './access';
import { app } from './app';
import { sweepHubTokens } from './hubs';
import { sweepKeys } from './keys';
import { sweep } from './oauth';

export { HubSession } from './hub-session';
export { DeviceSession } from './session';

/** The privacy page says it: apps/web/src/screens/Legal.tsx. */
const LOG_DAYS = 30;

export default {
  fetch: app.fetch,
  /** Once a day: forgets who used what, the addresses that called a webhook, the integrations that ended, and the keys and tokens that a phone or a hub left behind. */
  async scheduled(_event, env) {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM audit_log WHERE at<?').bind(now - LOG_DAYS * 86_400_000),
      env.DB.prepare('DELETE FROM rate_limits WHERE window<?').bind(Math.floor(now / 60_000) - 1),
    ]);
    await sweepHubTokens(env.DB, now);
    await sweep(env.DB, now);
    await sweepKeys(env.DB, now);
  },
} satisfies ExportedHandler<Env>;
