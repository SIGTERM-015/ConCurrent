import { describe, expect, it } from 'vitest';
import { installedIn, newerIn } from './update';

const url = (v: string) => `https://github.com/SIGTERM-015/ConCurrent/releases/download/v${v}/concurrent-${v}.apk`;
const release = (version: string, label: string | null) => ({
  prerelease: version.includes('-'),
  assets: [{ label, browser_download_url: url(version) }, { label: '', browser_download_url: url(version) + '.tar.gz' }],
});
const releases = [
  release('0.2.0-nightly.3', 'Android app, revision 14'),
  release('0.2.0-nightly.2', 'Android app, revision 14'),
  release('0.1.0', 'Android app, revision 13'),
  release('0.1.0-nightly.1', null),
];

describe('a newer Android app', () => {
  it('is offered once the app itself changed', () => {
    expect(newerIn(releases, { version: '0.1.0-nightly.1', revision: 12, nightly: true })).toEqual({ revision: 14, url: url('0.2.0-nightly.3') });
    expect(newerIn(releases, { version: '0.2.0-nightly.2', revision: 14, nightly: true })).toBeNull();
    expect(newerIn([], { version: '0.1.0-nightly.1', revision: 12, nightly: true })).toBeNull();
  });
  it('comes from a stable release for who has one', () => {
    expect(newerIn(releases, { version: '0.0.9', revision: 12, nightly: false })).toEqual({ revision: 13, url: url('0.1.0') });
    expect(newerIn(releases, { version: '0.1.0', revision: 13, nightly: false })).toBeNull();
  });
  it('comes from a stable release for the app that nightlies used to have', () => {
    expect(newerIn(releases, { version: '0.1.0-nightly.1', revision: 12, nightly: false })).toEqual({ revision: 13, url: url('0.1.0') });
  });
  it('never sends anyone elsewhere', () => {
    const other = [{ prerelease: false, assets: [{ label: 'Android app, revision 99', browser_download_url: 'https://example.com/a.apk' }] }];
    expect(() => newerIn(other, { version: '0.1.0', revision: 13, nightly: false })).toThrow();
  });
  it('is not looked for in an app that somebody built', () => {
    expect(installedIn(new URLSearchParams('android=0&version=0.0.0-dev&revision=0'))).toBeNull();
    expect(installedIn(new URLSearchParams('android=0'))).toBeNull();
    expect(installedIn(new URLSearchParams('android=0&version=0.1.0&revision=13'))).toEqual({ version: '0.1.0', revision: 13, nightly: false });
    expect(installedIn(new URLSearchParams('android=0&app=nightly&version=0.2.0-nightly.3&revision=14'))).toEqual({ version: '0.2.0-nightly.3', revision: 14, nightly: true });
  });
});
