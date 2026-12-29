import { expect, it } from 'vitest';
import cases from '../test/cases/device-change.json';
import { changed, type DeviceChange, type DeviceView } from './index';

it.each(cases)('$name, as in the server and in the app', ({ before, change, after }) => {
  expect(changed(before as DeviceView, change as DeviceChange)).toEqual(after);
});
it('a warning of its own does not follow the general one', () => {
  expect(changed({ warn: null, ownWarn: false } as DeviceView, { warn: 600 })).toEqual({ warn: 600, ownWarn: true });
});
