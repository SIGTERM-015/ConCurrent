// The hub on the USB of this computer: how it is now, and its set-up. The relay itself is src/cable/computer.ts.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { explain } from '../api/errors';
import { leave } from '../api/made';
import { browserName, computer, type At } from '../cable/computer';
import { SetUpRun, type Work } from '../cable/connect';
import { planFor, type Pair, type SetUp } from '../cable/match';
import { t } from '../ui/language';
import { useHere } from '../ui/leave';
import { AGAIN, Failure, Problem } from '../ui/notice';
import { type Back, Under } from '../ui/screen';
import { Pairing, readMine } from './Cable';
import type { Done } from './Setup';

export const AT: Record<At, string> = {
  elsewhere: t('En otra pestaña', 'In another tab'),
  out: t('Sin cable', 'No cable'),
  looking: t('Buscando el hub', 'Looking for the hub'),
  unpaired: t('Con otro hub', 'With another hub'),
  starting: t('Arrancando', 'Starting'),
  offline: t('Sin conexión', 'Offline'),
  on: t('Conectado', 'Connected'),
};

export function useComputer() {
  const [, redraw] = useState({});
  useEffect(() => computer.subscribe(() => redraw({})), []);
  return computer;
}

const setUpOf = (hub: NonNullable<typeof computer.hub>): SetUp => (hub.firmware === 'pishock' ? { ...hub, shockers: hub.shockers.map(({ id }) => id) } : hub);
const sameAs = (a: Pair, b: Pair) => a.device === b.device && a.shocker === b.shocker && a.model === b.model;

/** One at a time: a device that gets its USB by itself, and a set-up that somebody has open. */
let turn: Promise<unknown> = Promise.resolve();
function connectHere(run: SetUpRun, work: Work): Promise<string[]> {
  const mine = turn.then(async () => {
    // Somebody left while it waited for its turn. What this browser has stays as it is.
    if (run.left) return [];
    const isHere = ({ device, ...rest }: Work['choices'][number]) => device !== undefined && computer.keys.some((key) => sameAs(key, { device, ...rest }));
    const choices = work.choices.filter((one) => !isHere(one));
    // What this browser had for the same device, or for the same shocker, comes first: each has one key here.
    await computer.turnOff(computer.keys.filter((key) => choices.some(({ device, shocker, model }) => key.device === device || (key.shocker === shocker && key.model === model))));
    return run.connect({ ...work, choices }, { give: (pair, key) => computer.pair({ ...pair, ...key }) });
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

/** The hub that a set-up is about, for as long as its screen is open. */
export function usePlugged() {
  const { hub } = useComputer();
  const [busy, setBusy] = useState(false);
  const plug = async (another = false) => {
    setBusy(true);
    await computer.choose(another);
    setBusy(false);
  };
  useEffect(() => {
    computer.setUp();
    // The tap that opened this screen is enough for the browser to let somebody pick the port, and a known one needs none.
    if (!computer.hub && computer.at === 'out') void plug();
    return () => computer.leave();
  }, []);
  return { hub, busy, plug };
}

/** Until it is there. `error` is what went wrong before the hub went away, and `class` the one of the screen that comes next. */
export function NoHub({ back, title, class: look, busy, plug, error = null }: { back: Back; title: string; class?: string; error?: string | null } & Pick<ReturnType<typeof usePlugged>, 'busy' | 'plug'>) {
  const { at, keys, problem } = useComputer();
  return (
    <Under {...(look && { class: look })} back={back} title={title}>
      {(at !== 'out' || keys.length > 0) && (
        <p class="sub pad" role="status">
          {AT[at]}
        </p>
      )}
      <Failure text={problem ?? error} />
      {(at === 'out' || (at === 'elsewhere' && !keys.length)) && (
        <div class="actions">
          <button class="action" disabled={busy} onClick={() => void plug(problem !== null)}>
            {problem || at === 'elsewhere' ? AGAIN : t('Conectar', 'Connect')}
          </button>
        </div>
      )}
    </Under>
  );
}

type Props = {
  api: ApiClient;
  back: Back;
  /** The device that gets it, when it is about one. */
  only?: string | undefined;
  /** With the devices that have their hub here now. */
  onDone: Done;
};
/** The step where each shocker of the hub gets its device. */
export function ConnectHub({ api, back, only, onDone }: Props) {
  const { keys } = useComputer();
  const { hub, busy, plug } = usePlugged();
  const run = useRef(new SetUpRun(api, browserName())).current;
  /** What was connected in this visit. */
  const done = useRef<{ ids: string[]; made: boolean }>({ ids: [], made: false }).current;
  const over = useRef(false);
  const here = useHere();
  useEffect(() => () => leave(run.undo()), []);
  const [failed, setFailed] = useState<{ ids: string[]; made: boolean; why: string } | null>(null);
  const finish = async (ids: string[], made: boolean) => {
    if (over.current) return;
    over.current = true;
    setFailed(null);
    try {
      await onDone(ids, made, () => here.current);
    } catch (e) {
      over.current = false;
      setFailed({ ids, made, why: explain(e) });
    }
  };
  // It is all there, and only this page does not know yet.
  if (failed)
    return (
      <Under back={back} title="USB">
        <Problem text={failed.why} run={() => void finish(failed.ids, failed.made)} />
      </Under>
    );

  if (!hub) return <NoHub back={back} title="USB" busy={busy} plug={plug} />;
  return (
    <Pairing
      key={hub.firmware}
      api={api}
      hub={setUpOf(hub)}
      known={keys}
      only={only}
      alone
      onConnect={async (work, last) => {
        done.ids.push(...(await connectHere(run, work)));
        done.made ||= work.choices.some((one) => one.name !== undefined);
        if (last) await finish(done.ids, done.made);
      }}
      onNothing={(here) => void finish(done.ids.length ? done.ids : here, done.made)}
      onOther={() => void plug(true)}
      frame={(title, children) => (
        <Under back={back} title={title}>
          {children}
        </Under>
      )}
    />
  );
}
