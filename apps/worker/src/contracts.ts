import { driverConfigSchema } from '@concurrent/drivers';
import { InvitationSchema, DeviceSchema, MemberSchema, SpaceSchema } from '@concurrent/core';
import { z } from 'zod';

export const SpaceInput = SpaceSchema.pick({ name: true });
const remoteLink = { connectionId: z.string().min(1), remoteId: z.string().min(1).max(1024) };
const basicDevice = DeviceSchema.pick({ name: true, kind: true });
export const DeviceInput = z.union([basicDevice, basicDevice.extend(remoteLink)]);
export const DeviceUpdate = z.union([
  basicDevice.pick({ name: true }),
  z.strictObject({ name: DeviceSchema.shape.name.optional(), ...remoteLink }),
]);
export const MemberInput = MemberSchema.pick({ userId: true, name: true });
export const MemberUpdate = z.strictObject({ name: z.string().trim().min(1).max(128).nullable() });
export const LiveMessage = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('hold'),
    level: z.int().min(0).max(100),
    mode: z.enum(['vibrate', 'sound', 'shock']).default('vibrate'),
  }),
  z.strictObject({ type: z.literal('release') }),
]);

export const ConnectionInput = z
  .strictObject({
    kind: DeviceSchema.shape.kind,
    label: z.string().trim().min(1).max(128),
    config: driverConfigSchema,
  })
  .refine((value) => value.kind === value.config.kind);
export const ConnectionInfo = z.strictObject({
  id: z.string(),
  kind: DeviceSchema.shape.kind,
  label: z.string(),
  createdAt: z.iso.datetime(),
  deviceIds: z.array(z.string()),
});

export const DeviceInvitationInput = z.discriminatedUnion('kind', [
  InvitationSchema.options[0].partial({ devices: true }),
  InvitationSchema.options[1].partial({ devices: true }),
]);
