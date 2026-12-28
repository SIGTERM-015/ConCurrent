import { defineConfig } from 'vitest/config';
import { slowFirst } from '../../scripts/slow-first.mts';

const sequencer = slowFirst(['session-budget', 'session-interrupted', 'session-awake', 'session-live', 'session-warning', 'session-cable-sleep']);

export default defineConfig({ test: { testTimeout: 15000, hookTimeout: 20000, sequence: { sequencer } } });
