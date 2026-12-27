/** The docs of a version: stable at the root, everything else under /nightly. As in apps/docs/site.mjs. */
export const docsOf = (channel: 'dev' | 'nightly' | 'stable') =>
  `https://docs.concurrent.sigterm.vodka/${channel === 'stable' ? '' : 'nightly/'}`;
