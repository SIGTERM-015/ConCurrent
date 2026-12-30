import { expect, it, vi } from 'vitest';
import { signingSecret } from './credentials';

it('says in the log which secret is too short, and never what it is', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect(signingSecret({ GUEST_TOKEN_SECRET: 'x'.repeat(32) })).toBe('x'.repeat(32));
    expect(log).not.toHaveBeenCalled();
    for (const secret of [undefined, '', 'hunter2-hunter2-hunter2-hunter2']) expect(() => signingSecret({ GUEST_TOKEN_SECRET: secret })).toThrow('signing_unavailable');
    expect(log.mock.calls).toEqual(Array(3).fill(['GUEST_TOKEN_SECRET has fewer than 32 characters']));
  } finally {
    log.mockRestore();
  }
});
