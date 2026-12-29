import type { DeviceView } from '@concurrent/core';
import { expect, it } from 'vitest';
import { choiceOf, choose, nextWay, routeOf } from './way';

const both = (usb: boolean | null, wifi: boolean | null): DeviceView['ways'] => [{ way: 'usb', online: usb }, { way: 'wifi', online: wifi }];

it('leaves everything to the server until somebody chooses', () => {
  expect(choiceOf('new')).toEqual({ way: null, failover: true });
  expect(routeOf('new', both(true, true))).toEqual({});
});

it('goes with each order as it was chosen for that device', () => {
  choose('d1', { way: 'wifi', failover: true });
  choose('d2', { way: null, failover: false });
  expect(routeOf('d1', both(true, true))).toEqual({ way: 'wifi' });
  expect(routeOf('d2', both(true, true))).toEqual({ failover: false });
});

it('counts for nothing once there is one way, which could be the other one', () => {
  choose('d3', { way: 'usb', failover: false });
  expect(routeOf('d3', [{ way: 'wifi', online: true }])).toEqual({});
  expect(routeOf('d3', [])).toEqual({});
});

it('is USB while the hub is there, or else Wi-Fi, unless another one was chosen', () => {
  expect(nextWay(both(true, true), { way: null, failover: true })).toBe('usb');
  expect(nextWay(both(false, null), { way: null, failover: true })).toBe('wifi');
  expect(nextWay(both(true, true), { way: 'wifi', failover: true })).toBe('wifi');
});

it('is the other one while the first is known to be offline, unless that was turned off', () => {
  expect(nextWay(both(false, null), { way: 'usb', failover: true })).toBe('wifi');
  expect(nextWay(both(true, false), { way: 'wifi', failover: true })).toBe('usb');
  expect(nextWay(both(false, true), { way: 'usb', failover: false })).toBe('usb');
  expect(nextWay(both(false, false), { way: 'usb', failover: true })).toBe('usb');
});
