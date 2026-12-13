import { DeviceSchema, MemberSchema, SpaceSchema } from '@concurrent/core';
import { z } from 'zod';

export const SpaceInput = SpaceSchema.pick({ name: true });
export const DeviceInput = DeviceSchema.pick({ name: true, kind: true });
export const DeviceUpdate = DeviceInput.pick({ name: true });
export const MemberInput = MemberSchema.pick({ userId: true, name: true });
export const MemberUpdate = z.strictObject({ name: z.string().trim().min(1).max(128).nullable() });
export const LiveMessage = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('hold'), level: z.int().min(0).max(100) }),
  z.strictObject({ type: z.literal('release') }),
]);
