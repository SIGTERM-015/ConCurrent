import { describe, expect, it } from 'vitest';
import { shiftWindow } from './zone';

describe('schedules in local time', () => {
  it('moves a window and keeps its length', () => {
    expect(shiftWindow({ day: 5, start: '20:00', end: '23:30' }, -60)).toEqual({ day: 5, start: '19:00', end: '22:30' });
  });
  it('changes the day when the start crosses midnight, also at the end of the week', () => {
    expect(shiftWindow({ day: 1, start: '00:30', end: '02:00' }, -60)).toEqual({ day: 0, start: '23:30', end: '01:00' });
    expect(shiftWindow({ day: 0, start: '00:30', end: '02:00' }, -60)).toEqual({ day: 6, start: '23:30', end: '01:00' });
    expect(shiftWindow({ day: 6, start: '23:30', end: '01:00' }, 60)).toEqual({ day: 0, start: '00:30', end: '02:00' });
  });
});
