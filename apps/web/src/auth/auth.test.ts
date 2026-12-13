import { describe, expect, it } from 'vitest';
import { frontendApi } from './clerk';
import { guestToken } from './index';

describe('guest links', () => {
  it('reads the token from /g/<token>', () => {
    expect(guestToken('/g/abc123.def-456_x')).toBe('abc123.def-456_x');
    expect(guestToken('/g/abc123.def-456_x/')).toBe('abc123.def-456_x');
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
    expect(() => frontendApi('sk_live_nope')).toThrow('not a Clerk publishable key');
  });
});
