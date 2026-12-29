import { DeviceSchema, MemberSchema, SpaceSchema, WarnSchema } from '@concurrent/core';
import { z } from 'zod';

export const SpaceInput = SpaceSchema.pick({ name: true });
export const DeviceInput = DeviceSchema.pick({ name: true, kind: true });
export const DeviceUpdate = DeviceSchema.pick({ name: true, kind: true })
  .extend({ worn: z.boolean(), paused: z.boolean(), pausedUntil: z.iso.datetime({ offset: true }), warn: WarnSchema.nullable(), ownWarn: z.literal(false) })
  .partial()
  .refine((change) => !(change.pausedUntil && change.paused === false), 'A pause that is over has no end')
  .refine((change) => !(change.warn !== undefined && change.ownWarn === false), 'A device that follows the general one has none of its own')
  .refine((change) => Object.keys(change).length > 0, 'Nothing to change');
export const MemberInput = MemberSchema.pick({ userId: true, name: true });
export const MemberUpdate = z.strictObject({ name: z.string().trim().min(1).max(128).nullable() });
