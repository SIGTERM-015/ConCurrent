declare const CONCURRENT_VERSION: string | undefined;

export type Channel = 'dev' | 'nightly' | 'stable';

export const version: string = typeof CONCURRENT_VERSION === 'string' ? CONCURRENT_VERSION : '0.0.0-dev';

export function channelOf(v: string): Channel {
  if (v.includes('-nightly.')) return 'nightly';
  if (v.includes('-')) return 'dev';
  return 'stable';
}
