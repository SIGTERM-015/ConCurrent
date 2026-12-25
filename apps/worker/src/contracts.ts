import { DeviceSchema, InvitationSchema, MemberSchema, SpaceSchema } from '@concurrent/core';
import { z } from 'zod';

export const SpaceInput = SpaceSchema.pick({ name: true });
export const DeviceInput = DeviceSchema.pick({ name: true, kind: true });
export const DeviceUpdate = DeviceSchema.pick({ name: true });
export const MemberInput = MemberSchema.pick({ userId: true, name: true });
export const MemberUpdate = z.strictObject({ name: z.string().trim().min(1).max(128).nullable() });
export const DeviceInvitationInput = z.discriminatedUnion('kind', [
  InvitationSchema.options[0].partial({ devices: true }),
  InvitationSchema.options[1].partial({ devices: true }),
]);
