import type { ConfigView } from '@concurrent/core';

export function channelOf(version: string): ConfigView['channel'] {
  if (version.includes('-nightly.')) return 'nightly';
  if (version.includes('-')) return 'dev';
  return 'stable';
}
