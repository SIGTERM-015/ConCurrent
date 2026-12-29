import type { ConfigView } from './contracts.ts';

/** The docs of a version: stable at the root, everything else under /nightly. As in apps/docs/site.mjs. */
export const docsOf = (channel: ConfigView['channel']) =>
  `https://docs.concurrent.sigterm.vodka/${channel === 'stable' ? '' : 'nightly/'}`;
