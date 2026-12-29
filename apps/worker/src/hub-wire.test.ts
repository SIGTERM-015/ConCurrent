import { expect, it } from 'vitest';
import { isPong, orderBytes, pingBytes } from './hub-wire';

// The bytes were read with the types and the verifier of the firmware of the hub (OpenShock 1.6.0), and those from the hub were
// written with them.
const hex = (bytes: ArrayBuffer) => Buffer.from(bytes).toString('hex');
const from = (text: string) => Uint8Array.from(Buffer.from(text, 'hex')).buffer;

it('writes a ping as the hub reads it', () => {
  expect(hex(pingBytes(1767225600000))).toBe('0c00000008000c000400080008000000010000001000000006000c0004000000000000000c00000000a8da769b010000');
});

it('writes an order as the hub reads it: a vibration at 20 for 1000 ms, for the CaiXianlin 2244', () => {
  expect(hex(orderBytes({ shocker: 2244, model: 'caixianlin' }, { mode: 'vibrate', intensity: 20, ms: 1000 }))).toBe(
    '0c00000008000c000400080008000000030000000c0000000600080004000000080000000400000001000000140000000e000c000800040009000a000600000010000000c408e80300021400',
  );
});

it.each([
  ['caixianlin', 'stop', '0000'],
  ['petrainer', 'shock', '0101'],
  ['petrainer998dr', 'vibrate', '0202'],
  ['wellturnt330', 'sound', '0303'],
] as const)('has the kind %s and the order %s of the hub', (model, mode, both) => {
  expect(hex(orderBytes({ shocker: 0, model }, { mode, intensity: 0, ms: 0 })).slice(144, 148)).toBe(both);
});

it('knows the answer to a ping among the rest that a hub says, and among what is no message', () => {
  const pong = '0c00000008000c000700080008000000000000010c000000080010000800040008000000c3ffffff40e2010000000000';
  const started = '0c00000008000c000700080008000000000000020c0000000800080000000400080000000c00000008000800040006000800000001000600';
  expect(isPong(from(pong))).toBe(true);
  expect([started, '', '00', 'ffffffff', '0400000000', pong.slice(0, 30)].map((bytes) => isPong(from(bytes)))).toEqual([false, false, false, false, false, false]);
});
