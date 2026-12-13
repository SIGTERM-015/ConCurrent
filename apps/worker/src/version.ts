export type Channel = 'dev' | 'nightly' | 'stable';

export function channelOf(version: string): Channel {
  if (version.includes('-nightly.')) return 'nightly';
  if (version.includes('-')) return 'dev';
  return 'stable';
}
