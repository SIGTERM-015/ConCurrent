import { describe, expect, it } from 'vitest';
import { createDriver, driverConfigSchema, OpenShockDriver, PiShockDriver } from '../src/index.ts';

describe('createDriver factory and config validation', () => {
  it('creates a PiShockDriver for kind=pishock', () => {
    const driver = createDriver({
      kind: 'pishock',
      username: 'alice',
      apiKey: 'key-1',
      shareCode: 'CODE1',
    });

    expect(driver).toBeInstanceOf(PiShockDriver);
    expect(driver.kind).toBe('pishock');
  });

  it('creates an OpenShockDriver for kind=openshock', () => {
    const driver = createDriver({
      kind: 'openshock',
      apiToken: 'token-1',
      shockerId: '11111111-2222-4333-8444-555555555555',
    });

    expect(driver).toBeInstanceOf(OpenShockDriver);
    expect(driver.kind).toBe('openshock');
  });

  it('rejects invalid configs via zod', () => {
    expect(() =>
      driverConfigSchema.parse({
        kind: 'openshock',
        apiToken: 'token-1',
        shockerId: 'not-a-uuid',
      }),
    ).toThrow();

    expect(() =>
      driverConfigSchema.parse({
        kind: 'pishock',
        username: '',
        apiKey: 'key',
        shareCode: 'CODE',
      }),
    ).toThrow();

    expect(() =>
      driverConfigSchema.parse({
        kind: 'unknown',
      }),
    ).toThrow();
  });
});
