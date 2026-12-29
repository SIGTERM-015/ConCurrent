import { GrantSchema, ModeSchema, WarnSchema } from '@concurrent/core';
import { z } from 'zod';
import type { Tool } from './mcp';

const id = z.string().min(1).max(256);
const device = z.strictObject({ deviceId: id.describe('Device id, as returned by list_devices') });
const PERSON =
  'The device is worn by a real person. Every command acts on their body. Only act on what they have agreed to, and stop at once if asked.';
const LIMITS =
  'The server enforces the caller\'s grant (allowed modes, intensity cap, duration cap, cooldown, schedule, expiry) and clamps or refuses the command. While nobody is wearing the device every command is refused with not_worn. A refusal is final: do not retry to get around it.';

export const SendCommandInput = z.strictObject({
  deviceId: device.shape.deviceId,
  mode: ModeSchema.describe('vibrate, sound (beep) or shock (electrostimulation)'),
  intensity: z.int().min(0).max(100).describe('Requested intensity, 0 to 100. The grant cap may lower it.'),
  durationMs: z.int().positive().max(60_000).describe('Requested duration in milliseconds. The grant cap may lower it.'),
  warn: WarnSchema.optional().describe('A short vibration one second before a shock, at most once every this many seconds. 0 is before every shock. The owner may already require it.'),
});
export const SetGrantInput = z.strictObject({
  deviceId: device.shape.deviceId,
  userId: id.describe('Member user id, as returned by list_members'),
  grant: GrantSchema,
});
export const ListMembersInput = z.strictObject({ spaceId: id.describe('Space id, as returned by list_devices') });

function tool<A>(t: Tool<A>): Tool {
  return t as Tool;
}
export const TOOLS: Tool[] = [
  tool({
    name: 'list_devices',
    title: 'List devices',
    description: 'Lists the devices the caller can see, with their space. ' + PERSON,
    input: z.strictObject({}),
    readOnly: true,
    destructive: false,
  }),
  tool({
    name: 'get_device_state',
    title: 'Read device state',
    description:
      'Reads the live state of one device: the requested level, the level the device acknowledged and when (epoch milliseconds).',
    input: device,
    readOnly: true,
    destructive: false,
  }),
  tool({
    name: 'send_command',
    title: 'Send a command',
    description: `Sends one vibrate, sound or shock command to a device. ${PERSON} ${LIMITS} The result is the device state after the command.`,
    input: SendCommandInput,
    readOnly: false,
    destructive: true,
  }),
  tool({
    name: 'stop',
    title: 'Emergency stop',
    description:
      'Stops any output on a device at once. Allowed to anyone who can view the device, even during a cooldown or outside the schedule. Use it whenever the person asks to stop or something looks wrong.',
    input: device,
    readOnly: false,
    destructive: false,
  }),
  tool({
    name: 'list_members',
    title: 'List members',
    description: 'Lists the members of a space. Only the space owner may call it. Webhooks appear as members whose id starts with "webhook:".',
    input: ListMembersInput,
    readOnly: true,
    destructive: false,
  }),
  tool({
    name: 'set_grant',
    title: 'Set a grant',
    description: `Creates or replaces what one member may do with one device, which then has its own permission and does not follow their general one. Only the device owner may call it. ${PERSON} Never widen a grant the owner did not ask for.`,
    input: SetGrantInput,
    readOnly: false,
    destructive: true,
  }),
];

export const INSTRUCTIONS =
  'ConCurrent is a shared remote for PiShock and OpenShock devices. ' +
  PERSON +
  ' ' +
  LIMITS +
  ' Use stop whenever in doubt.';
