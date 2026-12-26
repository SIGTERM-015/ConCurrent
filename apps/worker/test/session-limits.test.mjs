import { createHmac, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { grant, setup, sleep, until } from './faults.mjs';
import { origin } from './worker.mjs';

const b = setup();

it('accepts the shortest OpenShock command', async () => {
  const { w } = b;
  const f = await w.linked('openshock');
  const out = [];
  for (const [ms, dbDelay] of [[300, 0], [300, 0], [300, 0], [350, 30], [400, 60]]) {
    await w.faults({ set: { dbDelay } });
    const r = await w.call(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: ms });
    out.push(`${ms} ms, database ${dbDelay} ms -> ${r.status} ${r.ok ? '' : await r.text()}`);
    await sleep(500);
  }
  expect(out.every((x) => x.includes('200'))).toBe(true);
});

it('does not count the wait for a stop against a short command', async () => {
  const { w } = b;
  const f = await w.linked();
  const m = await w.live(f, await w.join(f, 'm', grant));
  m.hold(20);
  await until(() => b.outputs().length);
  await sleep(200);
  w.provider.delayOf = (c) => (c.mode === 'stop' ? { after: 1200 } : null);
  const r = await w.call(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 60, durationMs: 1000 });
  expect(r.status).toBe(200);
  expect(b.outputs().at(-1)).toMatchObject({ intensity: 60, ms: 1000 });
  m.lift();
  await until(() => m.last().acknowledgedLevel === 0);
  m.close();
});

it('counts the cooldown from the end of the output', async () => {
  const { w } = b;
  const f = await w.linked();
  const jwt = await w.join(f, 'm4', { ...grant, maxDuration: 2, cooldown: 2 });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000) {
    await w.call(f.device + '/commands', jwt, 'POST', { mode: 'vibrate', intensity: 30, durationMs: 2000 });
    await sleep(40);
  }
  const total = b.outputs().filter((c) => c.at - t0 < 8000).reduce((n, c) => n + c.ms, 0);
  expect(total).toBeLessThan(5100);
});

it('accepts a webhook stop over the limit of the webhook', async () => {
  const { w } = b;
  const f = await w.linked();
  const rules = [
    { when: [{ path: '$.e', op: 'eq', value: 'stop' }], command: { mode: 'stop' } },
    { when: [], command: { mode: 'vibrate', intensity: 5, durationMs: 100 } },
  ];
  const h = await w.json(f.device + '/webhooks', w.owner, 'POST', { name: 'h', rules, grant }, 201);
  const fire = (e) => {
    const body = JSON.stringify({ e }), t = Math.floor(Date.now() / 1000), n = randomUUID();
    const v1 = createHmac('sha256', h.secret).update(`${t}.${n}.${body}`).digest('hex');
    return w.mf.dispatchFetch(origin + h.url, { method: 'POST', body, headers: { 'X-Concurrent-Signature': `t=${t},n=${n},v1=${v1}` } });
  };
  // The limit is counted per clock minute.
  if (new Date().getSeconds() > 50) await sleep(11_000);
  for (let i = 0; i < 60; i += 10) await Promise.all(Array.from({ length: 10 }, () => fire('go')));
  expect((await fire('go')).status).toBe(429);
  const r = await fire('stop');
  expect(r.status).toBe(200);
});

it('sends nothing for a grant with an intensity of 0', async () => {
  const { w } = b;
  const f = await w.linked();
  const jwt = await w.join(f, 'q5', { ...grant, shock: true, maxIntensity: 0 });
  const r = await w.call(f.device + '/commands', jwt, 'POST', { mode: 'shock', intensity: 90, durationMs: 1000 });
  expect(r.status).toBe(403);
  expect(b.outputs()).toEqual([]);
});
