import type { DeviceDriver, DriverKind } from '@concurrent/core';
import { timingFor } from '@concurrent/drivers';

/** Stands in for a device with no linked account. It paces output like the real provider and accepts everything. */
export const simulator = (kind: DriverKind): DeviceDriver => ({
  kind,
  timing: timingFor(kind),
  send: async () => ({ ok: true }),
  warm() {},
  stop: async () => ({ ok: true }),
  status: async () => ({ online: null }),
});
