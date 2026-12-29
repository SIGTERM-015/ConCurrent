import { describe, expect, it } from 'vitest';
import { frontendApi } from './clerk';
import { guestAuth, invitationIn, invitationPath } from './index';

const CODE = 'K7QF-2M0P-91BC';

describe('invitations', () => {
  it('reads the code from /g/<code>', () => {
    for (const path of ['/g/' + CODE, `/g/${CODE}/`, '/g/k7qf2m0p91bc']) expect(invitationIn(path)).toBe(CODE);
    for (const path of ['/', '/g/', '/g/short', `/g/${CODE}/extra`]) expect(invitationIn(path)).toBe(null);
  });
  it('takes a typed code or a pasted link to this site only', () => {
    for (const typed of [`https://here.test/g/${CODE}\n`, `here.test/g/${CODE}`, 'k7qf 2m0p 91bc'])
      expect(invitationPath(typed, 'https://here.test')).toBe('/g/' + CODE);
    for (const typed of [`https://other.test/g/${CODE}`, 'https://here.test/', 'hello', ''])
      expect(invitationPath(typed, 'https://here.test')).toBe(null);
  });
  it('gives each browser an identity of its own behind the same public link', async () => {
    const [a, b] = await Promise.all([guestAuth(CODE).token(), guestAuth(CODE).token()]);
    expect(a).toMatch(/^cg_K7QF-2M0P-91BC_[\w-]{36}$/);
    expect(a).not.toBe(b);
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
