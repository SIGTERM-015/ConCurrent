import { describe, expect, it } from 'vitest';
import { frontendApi } from './clerk';
import { guestToken } from './index';

describe('guest links', () => {
  it('reads the token from /g/<token>', () => {
    expect(guestToken('/g/abc123.def-456_x')).toBe('abc123.def-456_x');
    expect(guestToken('/g/abc123.def-456_x/')).toBe('abc123.def-456_x');
  });
  it('opens links as long as the ones the Worker signs, up to 4096 characters', () => {
    expect(guestToken('/g/' + 'a'.repeat(573))).toBe('a'.repeat(573));
    expect(guestToken('/g/' + 'a'.repeat(4096))).toBe('a'.repeat(4096));
    expect(guestToken('/g/' + 'a'.repeat(4097))).toBe(null);
  });
  it('ignores other paths and short tokens', () => {
    expect(guestToken('/')).toBe(null);
    expect(guestToken('/g/')).toBe(null);
    expect(guestToken('/g/short')).toBe(null);
    expect(guestToken('/g/abc123456/extra')).toBe(null);
  });
});

describe('clerk publishable key', () => {
  it('decodes the Frontend API host', () => {
    expect(frontendApi('pk_test_' + btoa('clerk.example.com$'))).toBe('clerk.example.com');
  });
  it('rejects something that is not a key', () => {
    expect(() => frontendApi('sk_live_nope')).toThrow('Not a Clerk publishable key');
  });
});
