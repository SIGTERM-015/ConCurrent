import { describe, expect, it } from 'vitest';
import { frontendApi } from './clerk';
import { invitationIn, invitationPath } from './index';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const guest = (token: string) => ({ kind: 'guest', token });

describe('invitation links', () => {
  it('reads the token from /g/<token>', () => {
    expect(invitationIn('/g/abc123.def-456_x')).toEqual(guest('abc123.def-456_x'));
    expect(invitationIn('/g/abc123.def-456_x/')).toEqual(guest('abc123.def-456_x'));
  });
  it('tells a link to accept with an account from one that needs none', () => {
    expect(invitationIn('/g/' + ID)).toEqual({ kind: 'member', id: ID });
  });
  it('opens links as long as the ones the Worker signs, up to 4096 characters', () => {
    expect(invitationIn('/g/' + 'a'.repeat(4096))).toEqual(guest('a'.repeat(4096)));
    expect(invitationIn('/g/' + 'a'.repeat(4097))).toBe(null);
  });
  it('ignores other paths and short tokens', () => {
    for (const path of ['/', '/g/', '/g/short', '/g/abc123456/extra']) expect(invitationIn(path)).toBe(null);
  });
  it('takes a pasted link to this site only', () => {
    expect(invitationPath(` https://here.test/g/${ID}\n`, 'https://here.test')).toBe('/g/' + ID);
    for (const pasted of [`https://other.test/g/${ID}`, 'https://here.test/', ID, 'hola'])
      expect(invitationPath(pasted, 'https://here.test')).toBe(null);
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
