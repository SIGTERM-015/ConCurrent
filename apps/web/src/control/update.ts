// The page is always the latest. The Android app around it is installed by hand from GitHub, so the page tells when
// there is a newer one. Most releases leave the app as it was: each says which revision of the app it carries.
import { z } from 'zod';

const APP_KEY = 'concurrent-app-build';
const LATER_KEY = 'concurrent-app-later';
const RELEASES = 'https://api.github.com/repos/SIGTERM-015/ConCurrent/releases?per_page=100';
const DOWNLOADS = 'https://github.com/SIGTERM-015/ConCurrent/releases/download/';

const ReleasesSchema = z.array(
  z.object({
    prerelease: z.boolean(),
    assets: z.array(z.object({ label: z.string().nullable(), browser_download_url: z.string().startsWith(DOWNLOADS) })),
  }),
);
/** Nightly and stable are two apps, and one cannot update the other. */
export type Installed = { version: string; revision: number; nightly: boolean };
export type Update = { revision: number; url: string };

/** What an app from our releases says of itself in the address it opens. One that somebody built says nothing. */
export function installedIn(query: URLSearchParams): Installed | null {
  const version = query.get('version') ?? '', revision = Number(query.get('revision'));
  return version && Number.isInteger(revision) && revision > 0 ? { version, revision, nightly: query.get('app') === 'nightly' } : null;
}
export const noteInstalled = (app: Installed) => sessionStorage.setItem(APP_KEY, JSON.stringify(app));

/** The newest app of the same channel, when it is newer than this one. */
export function newerIn(releases: unknown, { revision, nightly }: Installed): Update | null {
  const found = ReleasesSchema.parse(releases)
    .filter((release) => release.prerelease === nightly)
    .flatMap(({ assets }) => assets.map((asset) => ({ url: asset.browser_download_url, revision: Number(/^Android app, revision (\d+)$/.exec(asset.label ?? '')?.[1] ?? 0) })));
  const newest = found.reduce<Update | null>((best, next) => (next.revision > (best?.revision ?? revision) ? next : best), null);
  return newest;
}

export async function findUpdate(): Promise<Update | null> {
  const saved = sessionStorage.getItem(APP_KEY);
  if (!saved) return null;
  const response = await fetch(RELEASES, { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', referrerPolicy: 'no-referrer' });
  return response.ok ? newerIn(await response.json(), JSON.parse(saved) as Installed) : null;
}

/** "Later" holds until there is another one. */
export const postponed = ({ revision }: Update) => localStorage.getItem(LATER_KEY) === String(revision);
export const postpone = ({ revision }: Update) => localStorage.setItem(LATER_KEY, String(revision));
