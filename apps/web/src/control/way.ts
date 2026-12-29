// The way to a device that has several: which one to try first, and whether the other takes over when it fails. Each
// person chooses for themselves, and this browser remembers it for each device.
import { WaySchema, type DeviceView, type Way } from '@concurrent/core';
import { z } from 'zod';
import { storedJson } from '../ui/stored';

/** Without a way the server chooses: USB while the hub is there, or else Wi-Fi. */
const ChoiceSchema = z.object({ way: WaySchema.nullable(), failover: z.boolean() });
export type Choice = z.infer<typeof ChoiceSchema>;
type Ways = DeviceView['ways'];

const kept = storedJson('concurrent-ways', z.record(z.string(), ChoiceSchema), {});
/** It lasts as long as the page where the browser keeps nothing. */
let chosen: Record<string, Choice> | undefined;
const all = () => (chosen ??= kept.read());
export const choiceOf = (deviceId: string): Choice => all()[deviceId] ?? { way: null, failover: true };
export function choose(deviceId: string, choice: Choice) {
  chosen = { ...all(), [deviceId]: choice };
  kept.write(chosen);
}

/** What goes with each order. With one way there is nothing to choose, and what was chosen before must not hold it up. */
export function routeOf(deviceId: string, ways: Ways): { way?: Way; failover?: false } {
  if (ways.length < 2) return {};
  const { way, failover } = choiceOf(deviceId);
  return { ...(way && { way }), ...(!failover && { failover }) };
}
/** The way that the next order takes, as far as anyone knows. One that is known to be offline counts as failed. */
export function nextWay(ways: Ways, { way, failover }: Choice): Way {
  const online = (one: Way) => ways.find((each) => each.way === one)?.online;
  const first = way ?? (online('usb') ? 'usb' : 'wifi');
  const other = first === 'usb' ? 'wifi' : 'usb';
  return failover && online(first) === false && online(other) !== false ? other : first;
}

/** USB is all there is. In the offline panel that goes without saying. */
export const onlyUsb = ({ ways }: Pick<DeviceView, 'ways'>) => ways.length > 0 && ways.every(({ way }) => way === 'usb') && !window.concurrentHub;
