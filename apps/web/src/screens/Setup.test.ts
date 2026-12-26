import { describe, expect, it } from 'vitest';
import { parseRemoteId } from './Setup';

describe('shocker by hand', () => {
  it('takes a PiShock number, a code or the whole link', () => {
    expect(parseRemoteId('pishock', ' 1001 ')).toBe('shocker:1001');
    expect(parseRemoteId('pishock', '17A2B3C4D5E')).toBe('share:17A2B3C4D5E');
    expect(parseRemoteId('pishock', 'https://pishock.com/#/Control?sharecode=17A2B3C4D5E')).toBe('share:17A2B3C4D5E');
    expect(parseRemoteId('pishock', 'no vale')).toBe(null);
  });
  it('takes only a UUID for OpenShock', () => {
    expect(parseRemoteId('openshock', '11111111-2222-4333-8444-55555555555A')).toBe('11111111-2222-4333-8444-55555555555a');
    expect(parseRemoteId('openshock', '1001')).toBe(null);
  });
});
