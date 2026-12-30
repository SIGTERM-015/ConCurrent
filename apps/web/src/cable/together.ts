// What the page does by itself with the hub on the USB of this computer. The set-up that somebody goes through is src/screens/ConnectHub.tsx.
import { useEffect, useRef } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { explain } from '../api/errors';
import { useChanges } from '../ui/changes';
import { browserName, computer } from './computer';
import { readMine, SetUpRun, type Work } from './connect';
import { planFor, type Pair, type SetUp } from './match';

export function useComputer() {
  useChanges(computer);
  return computer;
}

export const setUpOf = (hub: NonNullable<typeof computer.hub>): SetUp => (hub.firmware === 'pishock' ? { ...hub, shockers: hub.shockers.map(({ id }) => id) } : hub);
const sameAs = (a: Pair, b: Pair) => a.device === b.device && a.shocker === b.shocker && a.model === b.model;

/** One at a time: a device that gets its USB by itself, and a set-up that somebody has open. */
let turn: Promise<unknown> = Promise.resolve();
export function connectHere(run: SetUpRun, work: Work): Promise<string[]> {
  const mine = turn.then(async () => {
    // Somebody left while it waited for its turn. What this browser has stays as it is.
    if (run.left) return [];
    const isHere = ({ device, ...rest }: Work['choices'][number]) => device !== undefined && computer.keys.some((key) => sameAs(key, { device, ...rest }));
    const choices = work.choices.filter((one) => !isHere(one));
    // What this browser had for the same device, or for the same shocker, comes first: each has one key here.
    await computer.turnOff(computer.keys.filter((key) => choices.some(({ device, shocker, model }) => key.device === device || (key.shocker === shocker && key.model === model))));
    return run.connect({ ...work, choices }, { give: (pair, { id, secret }) => computer.pair({ ...pair, id }, secret) });
  });
  turn = mine.catch(() => {});
  return mine;
}

/**
 * A hub that is on the USB of this computer, and whose shocker is a device of this person, gets USB without asking. Only by
 * the number that PiShock gave it, and not where somebody took it away.
 */
export function useTogether(api: ApiClient, devices: readonly Device[] | null, onConnected: (names: string[]) => void) {
  const { hub, keys } = useComputer();
  /** The ones that were tried, so that one that fails is not tried without end. */
  const tried = useRef(new Set<string>()).current;
  const mine = (devices ?? []).filter((d) => d.owner);
  const sure = hub?.firmware === 'pishock' && !computer.isSettingUp ? planFor(setUpOf(hub), mine, {}, keys).sure.filter(({ device }) => !computer.refused(device) && !tried.has(device)) : [];
  useEffect(() => {
    if (!sure.length) return;
    for (const { device } of sure) tried.add(device);
    void (async () => {
      // Read again: what the page has may be old.
      const read = await readMine(api);
      const now = computer.hub?.firmware === 'pishock' ? planFor(setUpOf(computer.hub), read.devices, read.radios, computer.keys).sure : [];
      const choices = now.filter((one) => sure.some((pair) => sameAs(pair, one)));
      // The hub went away meanwhile. It gets another try when it is back.
      if (!computer.hub) for (const { device } of sure) tried.delete(device);
      if (!choices.length) return;
      const run = new SetUpRun(api, browserName());
      await connectHere(run, { kind: 'pishock', devices: read.devices, choices, force: false }).finally(() => run.undo());
      onConnected(choices.map(({ device }) => read.devices.find((d) => d.id === device)!.name));
    })().catch((e) => console.error(explain(e)));
  }, [sure.map(({ device }) => device).join()]);
}
