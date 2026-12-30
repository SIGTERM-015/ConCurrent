// The keys of the devices whose hub is on the USB of this computer. They stay in this browser, apart for each account, and without
// their secrets: whoever copies what a browser keeps gets none (src/cable/server.ts). And the number of a shocker while its device has none.
import { ShockerModelSchema } from '@concurrent/core';
import { z } from 'zod';
import { storedJson, storedText } from '../ui/stored';

const CableKeySchema = z.object({
  id: z.string(),
  /** The one of the server. */
  device: z.string(),
  /** How the hub calls it. */
  shocker: z.int(),
  /** Only with OpenShock. */
  model: ShockerModelSchema.optional(),
});
export type CableKey = z.infer<typeof CableKeySchema>;

const SavedSchema = z.object({
  keys: z.array(CableKeySchema),
  /** Turned off here, and the server does not know yet. */
  off: z.array(CableKeySchema.pick({ id: true, device: true })),
  /** The devices whose USB somebody took away from here. They do not get it back by themselves. */
  no: z.array(z.string()).default([]),
});
export type Saved = z.infer<typeof SavedSchema>;

export const KEYS_KEY = 'concurrent-usb';
const all = storedJson(KEYS_KEY, z.record(z.string(), SavedSchema), {});
export const keyStore = {
  read: (userId: string): Saved => all.read()[userId] ?? { keys: [], off: [], no: [] },
  write(userId: string, saved: Saved) {
    const { [userId]: _, ...others } = all.read();
    all.write(saved.keys.length || saved.off.length || saved.no.length ? { ...others, [userId]: saved } : others);
  },
};
// The versions until 2026-12-30 kept the secrets here too, of every account. Reading leaves them out. Each one ends when its owner opens
// the page and gets another.
if (storedText(KEYS_KEY).read()?.includes('"secret"')) all.write(all.read());

const BetweenSchema = z.record(z.string(), CableKeySchema.pick({ shocker: true, model: true }));
/** How a hub calls the shocker of a device. */
type Called = z.infer<typeof BetweenSchema>[string];
const shockers = storedJson('concurrent-shockers', BetweenSchema, {});
/**
 * The shockers of the devices that are between two firmwares, or whose owner signed out. The account that said the number goes first
 * and the key that has it comes last, so in the middle nobody else knows it. It is what somebody chose, and no proof.
 */
export const between = {
  read: (): Readonly<Record<string, Called>> => shockers.read(),
  write(device: string, called: Called | null) {
    const { [device]: _, ...others } = shockers.read();
    const next = called ? { ...others, [device]: called } : others;
    shockers.write(Object.keys(next).length ? next : null);
  },
};

const waiting = storedJson('concurrent-to-pair', z.array(z.string()), []);
/** The devices that were just made for a shocker that does not know its number yet. The Android app opens another page in between. */
export const toPair = {
  read: (): readonly string[] => waiting.read(),
  write: (devices: string[]) => waiting.write(devices.length ? devices : null),
  add: (device: string) => toPair.write([...toPair.read().filter((id) => id !== device), device]),
};
