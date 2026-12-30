import { describe, expect, it } from 'vitest';
import { checkCommand, type Grant } from '@concurrent/core';
import { renderCommand, WebhookRulesSchema } from '../src/webhook';
import { constantTimeEqual, isSignedWith, readSignature, sign, signatureHeader } from '../src/signature';

const rules = WebhookRulesSchema.parse([
  {
    when: [
      { path: '$.event', op: 'eq', value: 'donation' },
      { path: '$.amount', op: 'gte', value: 5 },
    ],
    command: { mode: 'vibrate', intensity: { path: '$.amount', scale: 2 }, durationMs: 1500 },
  },
  { when: [{ path: '$.event', op: 'eq', value: 'raid' }], command: { mode: 'shock', intensity: 40, durationMs: 800 } },
  { when: [{ path: '$.items[1].kind', op: 'exists' }], command: { mode: 'stop' } },
]);

describe('webhook templates', () => {
  it('renders the first matching rule with a templated intensity', () => {
    expect(renderCommand(rules, { event: 'donation', amount: 12.4 })).toEqual({
      rule: 0,
      command: { mode: 'vibrate', intensity: 25, durationMs: 1500 },
    });
    expect(renderCommand(rules, { event: 'raid' })).toEqual({
      rule: 1,
      command: { mode: 'shock', intensity: 40, durationMs: 800 },
    });
    expect(renderCommand(rules, { items: [{}, { kind: 'x' }] })).toEqual({ rule: 2, command: { mode: 'stop' } });
    expect(renderCommand(rules, { event: 'donation', amount: 4 })).toBeNull();
    expect(renderCommand(rules, { event: 'donation', amount: '50' })).toBeNull();
  });

  it('keeps a templated intensity inside 0..100 and the grant ceiling clamps it again', () => {
    const rendered = renderCommand(rules, { event: 'donation', amount: 900 });
    expect(rendered?.command).toEqual({ mode: 'vibrate', intensity: 100, durationMs: 1500 });
    const grant: Grant = {
      view: true,
      vibrate: true,
      sound: false,
      shock: false,
      maxIntensity: 30,
      maxDuration: 1,
      cooldown: 0,
      games: false,
      webhooks: false,
    };
    expect(checkCommand({ grant, owner: false, worn: true }, rendered!.command, 0, null)).toEqual({
      allowed: true,
      clamped: { mode: 'vibrate', intensity: 30, durationMs: 1000 },
    });
  });

  it('does not read inherited properties', () => {
    const proto = WebhookRulesSchema.parse([
      { when: [{ path: '$.constructor', op: 'exists' }], command: { mode: 'stop' } },
    ]);
    expect(renderCommand(proto, {})).toBeNull();
  });

  it('rejects paths outside the dotted form', () => {
    expect(
      WebhookRulesSchema.safeParse([{ when: [{ path: '$..a', op: 'exists' }], command: { mode: 'stop' } }]).success,
    ).toBe(false);
  });
});

describe('webhook signatures', () => {
  const secret = 'whsec_test';
  const nonce = 'abcdefghijklmnop';
  it('accepts a fresh signature and names each failure', async () => {
    const body = '{"event":"raid"}';
    const digest = await sign(secret, 1000, nonce, body);
    const header = signatureHeader(1000, nonce, digest);
    expect(readSignature(header, 1200)).toEqual({ ok: true, timestamp: 1000, nonce, digest });
    expect(await isSignedWith(secret, { timestamp: 1000, nonce, digest }, body)).toBe(true);
    expect(await isSignedWith(secret, { timestamp: 1000, nonce, digest }, body + ' ')).toBe(false);
    expect(await isSignedWith(secret, { timestamp: 1001, nonce, digest }, body)).toBe(false);
    expect(await isSignedWith('other', { timestamp: 1000, nonce, digest }, body)).toBe(false);
    expect(readSignature(header, 1301)).toEqual({ ok: false, reason: 'stale' });
    for (const bad of [undefined, 'v1=' + digest]) expect(readSignature(bad, 1000)).toEqual({ ok: false, reason: 'malformed' });
  });
  it('compares strings of any length', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
  });
});
