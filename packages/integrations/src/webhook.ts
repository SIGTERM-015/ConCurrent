import type { Command } from '@concurrent/core';
import { z } from 'zod';

// A JSON path in the small dotted form `$.a.b[0].c`. Anything richer is rejected when the webhook is saved.
const path = z
  .string()
  .max(256)
  .regex(/^\$(?:\.[A-Za-z_][\w-]*|\[\d{1,4}\])*$/, 'Use a path like $.event.level or $.items[0].kind');
const literal = z.union([z.string().max(256), z.number(), z.boolean(), z.null()]);
const Condition = z.discriminatedUnion('op', [
  z.strictObject({ path, op: z.literal('exists') }),
  z.strictObject({ path, op: z.enum(['eq', 'ne']), value: literal }),
  z.strictObject({ path, op: z.enum(['gt', 'gte', 'lt', 'lte']), value: z.number() }),
]);
// A templated intensity reads a number from the payload and multiplies it by `scale`. The result is rounded and
// kept inside 0..100 here. The device session then clamps it again to the webhook's own grant.
const Intensity = z.union([
  z.int().min(0).max(100),
  z.strictObject({ path, scale: z.number().positive().max(100).optional() }),
]);
const CommandTemplate = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('stop') }),
  z.strictObject({
    mode: z.enum(['vibrate', 'sound', 'shock']),
    intensity: Intensity,
    durationMs: z.int().positive().max(3_600_000),
  }),
]);
export const WebhookRuleSchema = z.strictObject({
  when: z.array(Condition).max(16),
  command: CommandTemplate,
});
export const WebhookRulesSchema = z.array(WebhookRuleSchema).min(1).max(32);
export type WebhookRule = z.infer<typeof WebhookRuleSchema>;

export function readPath(value: unknown, jsonPath: string): unknown {
  let current = value;
  for (const [, key, index] of jsonPath.slice(1).matchAll(/\.([^.[]+)|\[(\d+)\]/g)) {
    if (index !== undefined) {
      if (!Array.isArray(current)) return undefined;
      current = current[Number(index)];
    } else {
      if (current === null || typeof current !== 'object' || Array.isArray(current)) return undefined;
      if (!Object.hasOwn(current, key!)) return undefined;
      current = (current as Record<string, unknown>)[key!];
    }
  }
  return current;
}

function holds(condition: z.infer<typeof Condition>, payload: unknown): boolean {
  const found = readPath(payload, condition.path);
  switch (condition.op) {
    case 'exists':
      return found !== undefined;
    case 'eq':
      return found === condition.value;
    case 'ne':
      return found !== undefined && found !== condition.value;
    default: {
      if (typeof found !== 'number') return false;
      const { op, value } = condition;
      return op === 'gt' ? found > value : op === 'gte' ? found >= value : op === 'lt' ? found < value : found <= value;
    }
  }
}

/**
 * Picks the first rule whose conditions all hold and renders its command. A rule whose templated intensity is
 * missing or not a finite number does not match. The result is a valid `Command`, not yet checked against a grant.
 */
export function renderCommand(rules: WebhookRule[], payload: unknown): { rule: number; command: Command } | null {
  for (const [rule, { when, command }] of rules.entries()) {
    if (!when.every((condition) => holds(condition, payload))) continue;
    if (command.mode === 'stop') return { rule, command };
    let intensity: number;
    if (typeof command.intensity === 'number') intensity = command.intensity;
    else {
      const raw = readPath(payload, command.intensity.path);
      if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
      intensity = Math.min(100, Math.max(0, Math.round(raw * (command.intensity.scale ?? 1))));
    }
    return { rule, command: { mode: command.mode, intensity, durationMs: command.durationMs } };
  }
  return null;
}
