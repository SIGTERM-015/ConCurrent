// What the tests begin with. A test writes down only what it is about.
import type { DeviceView, StateFrame } from '@concurrent/core';

/** A device on USB of the person who looks, with nothing special. */
export const VIEW: DeviceView = {
  id: 'd1',
  name: 'Collar',
  spaceId: 's1',
  kind: 'pishock',
  owner: true,
  ownerName: 'Ada',
  linked: true,
  ways: [{ way: 'usb', online: true }],
  shocker: 420,
  worn: true,
  warn: null,
  ownWarn: false,
  told: false,
  takes: null,
  paused: false,
  pausedUntil: null,
  online: true,
  lastUse: null,
  grant: { view: true, vibrate: true, sound: true, shock: true, maxIntensity: 100, maxDuration: null, cooldown: 0, games: true, webhooks: true },
};
/** The same over Wi-Fi, for somebody else who may do this much with it. */
export const lent = (grant: Partial<DeviceView['grant']>): DeviceView => ({
  ...VIEW,
  owner: false,
  ownerName: 'Inés',
  ways: [{ way: 'wifi', online: null }],
  shocker: null,
  online: null,
  grant: { ...VIEW.grant, webhooks: false, ...grant },
});
export const QUIET: StateFrame = {
  type: 'state',
  simulated: false,
  mode: null,
  requestedLevel: 0,
  acknowledgedLevel: 0,
  lastAckAt: null,
  stopUnconfirmed: false,
  busy: false,
  warning: false,
  way: null,
};
