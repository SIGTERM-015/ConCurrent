import type { DeviceView } from './contracts.ts';
import type { DriverKind } from './domain.ts';

/**
 * What the owner can change. A pause with an end is `pausedUntil`, one without is `paused`. `warn` is the vibration before the
 * shocks of the others on this device alone, and `ownWarn: false` makes it follow the general one. `kind` is for a hub that has
 * the other firmware now: its USB keys go, and an account must not be linked.
 */
export type DeviceChange = { worn: boolean } | { paused: boolean } | { pausedUntil: string } | { warn: number | null } | { ownWarn: false } | { name: string } | { kind: DriverKind };

/**
 * A device after its owner changed it, for whoever has no server to ask. The server does the same in SQL and the Android app in
 * `CableKey.changed`: test/cases/device-change.json holds the three together.
 */
export function changed(view: DeviceView, change: DeviceChange): DeviceView {
  if ('pausedUntil' in change) return { ...view, paused: true, ...change };
  const resumed = 'paused' in change || ('worn' in change && !change.worn && view.pausedUntil !== null);
  return { ...view, ...(resumed && { paused: false, pausedUntil: null }), ...('warn' in change && { ownWarn: true }), ...change };
}
