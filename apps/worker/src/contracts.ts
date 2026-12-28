import { DeviceSchema, InvitationSchema, MemberSchema, SpaceSchema, WarnSchema } from '@concurrent/core';
import { z } from 'zod';

export const SpaceInput = SpaceSchema.pick({ name: true });
export const DeviceInput = DeviceSchema.pick({ name: true, kind: true });
export const DeviceUpdate = DeviceSchema.pick({ name: true })
  .extend({ worn: z.boolean(), paused: z.boolean(), pausedUntil: z.iso.datetime({ offset: true }), warn: WarnSchema.nullable() })
  .partial()
  .refine((change) => !(change.pausedUntil && change.paused === false), 'A pause that is over has no end')
  .refine((change) => Object.keys(change).length > 0, 'Nothing to change');
export const MemberInput = MemberSchema.pick({ userId: true, name: true });
export const MemberUpdate = z.strictObject({ name: z.string().trim().min(1).max(128).nullable() });
export const DeviceInvitationInput = InvitationSchema.partial({ devices: true });
