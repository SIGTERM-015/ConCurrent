import type { DriverKind } from '@concurrent/core';
import { timingFor } from '@concurrent/drivers';
import type { Lane } from './connections';

/** Stands in for a device without any way to a hub. It paces output like the real provider and accepts everything. */
export const simulator = (kind: DriverKind): Lane => ({
  kind,
  way: null,
  link: 'simulator',
  down: null,
  timing: timingFor(kind),
  send: async () => ({ ok: true }),
  warm() {},
  stop: async () => ({ ok: true }),
  status: async () => ({ online: null }),
});
