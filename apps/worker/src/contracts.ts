import { DeviceSchema, InvitationSchema, MemberSchema, SpaceSchema } from '@concurrent/core';
import { z } from 'zod';

export const SpaceInput = SpaceSchema.pick({ name: true });
export const DeviceInput = DeviceSchema.pick({ name: true, kind: true });
export const DeviceUpdate = DeviceSchema.pick({ name: true })
  .extend({ paused: z.boolean() })
  .partial()
  .refine((change) => Object.keys(change).length > 0, 'Nothing to change');
export const MemberInput = MemberSchema.pick({ userId: true, name: true });
export const MemberUpdate = z.strictObject({ name: z.string().trim().min(1).max(128).nullable() });
export const DeviceInvitationInput = InvitationSchema.partial({ devices: true });
