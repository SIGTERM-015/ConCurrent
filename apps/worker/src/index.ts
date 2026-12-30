import type { Env } from './access';
import { app } from './app';
import { forgetOld } from './history';
import { sweepHubTokens } from './hubs';
import { sweepKeys } from './keys';
import { sweep } from './oauth';

export { AccountBudget } from './account-budget';
export { HubSession } from './hub-session';
export { DeviceSession } from './session';

export default {
  fetch: app.fetch,
  /** Once a day: forgets who used what, the addresses that called a webhook, the integrations that ended, and the keys and tokens that a phone or a hub left behind. */
  async scheduled(_event, env) {
    const now = Date.now();
    await env.DB.prepare('DELETE FROM rate_limits WHERE window<?').bind(Math.floor(now / 60_000) - 1).run();
    await sweepHubTokens(env.DB, now);
    await sweep(env.DB, now);
    await sweepKeys(env.DB, now);
    // It may take long, so the others do not wait for it.
    await forgetOld(env.DB, now);
  },
} satisfies ExportedHandler<Env>;
