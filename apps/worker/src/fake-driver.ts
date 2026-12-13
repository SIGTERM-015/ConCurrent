import type { DeviceDriver, DriverCommand, DriverResult, DriverStatus } from '@concurrent/core';

export class FakeDriver implements DeviceDriver {
  readonly kind = 'openshock';
  level = 0;
  async send(command: DriverCommand): Promise<DriverResult> {
    this.level = command.intensity;
    return { ok: true };
  }
  async stop(): Promise<DriverResult> {
    this.level = 0;
    return { ok: true };
  }
  async status(): Promise<DriverStatus> {
    return { online: true };
  }
}
