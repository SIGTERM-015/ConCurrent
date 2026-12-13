import { z } from 'zod';
import {
  OpenShockDriver,
  openShockConfigSchema,
  type OpenShockConfig,
  type OpenShockConfigInput,
} from './openshock.ts';
import {
  PiShockDriver,
  piShockConfigSchema,
  type PiShockConfig,
  type PiShockConfigInput,
} from './pishock.ts';
import type { DeviceDriver, DriverDependencies } from '@concurrent/core';

export const driverConfigSchema = z.discriminatedUnion('kind', [
  piShockConfigSchema,
  openShockConfigSchema,
]);

export type DriverConfigInput = PiShockConfigInput | OpenShockConfigInput;
export type DriverConfig = PiShockConfig | OpenShockConfig;

export function createDriver(
  config: DriverConfigInput,
  deps: DriverDependencies = {},
): DeviceDriver {
  const parsed = driverConfigSchema.parse(config);
  switch (parsed.kind) {
    case 'pishock':
      return new PiShockDriver(parsed, deps);
    case 'openshock':
      return new OpenShockDriver(parsed, deps);
  }
}

export {
  DEFAULT_OPENSHOCK_BASE_URL,
  DEFAULT_OPENSHOCK_USER_AGENT,
  OPENSHOCK_MAX_DURATION_MS,
  OPENSHOCK_MAX_INTENSITY,
  OPENSHOCK_MIN_DURATION_MS,
  OPENSHOCK_MIN_INTENSITY,
  OpenShockDriver,
  openShockConfigSchema,
  toOpenShockDurationMs,
} from './openshock.ts';
export type { OpenShockConfig, OpenShockConfigInput } from './openshock.ts';

export {
  DEFAULT_PISHOCK_BASE_URL,
  DEFAULT_PISHOCK_LOG_NAME,
  PISHOCK_MAX_DURATION_SEC,
  PISHOCK_MAX_INTENSITY,
  PISHOCK_MIN_DURATION_SEC,
  PISHOCK_MIN_INTENSITY,
  PiShockDriver,
  piShockConfigSchema,
  toPiShockDurationSeconds,
} from './pishock.ts';
export type { PiShockConfig, PiShockConfigInput } from './pishock.ts';

export type {
  DeviceDriver,
  DriverCommand,
  DriverDependencies,
  DriverKind,
  DriverMode,
  DriverResult,
  DriverStatus,
  FetchLike,
} from '@concurrent/core';
