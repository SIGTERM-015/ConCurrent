// The hub on the USB of this computer: how it is now, and its set-up. The relay itself is src/cable/computer.ts.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ApiClient } from '../api/client';
import { explain } from '../api/errors';
import { leave } from '../api/made';
import { browserName, computer, type At } from '../cable/computer';
import { SetUpRun } from '../cable/connect';
import { connectHere, setUpOf, useComputer } from '../cable/together';
import { t } from '../ui/language';
import { useHere } from '../ui/leave';
import { AGAIN, Failure, Problem } from '../ui/notice';
import { useSaving } from '../ui/saving';
import { type Back, Under } from '../ui/screen';
import { Pairing } from './Cable';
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

/** The hub that a set-up is about, for as long as its screen is open. */
export function usePlugged() {
  const { hub } = useComputer();
  const { busy, run } = useSaving();
  const plug = (another = false) => run(async () => void (await computer.choose(another)));
  useEffect(() => {
    computer.setUp();
    // The tap that opened this screen is enough for the browser to let somebody pick the port, and a known one needs none.
    if (!computer.hub && computer.at === 'out') void plug();
    return () => computer.leave();
  }, []);
  return { hub, busy, plug };
}

/** Until it is there. `error` is what went wrong before the hub went away. */
export function NoHub({ busy, plug, error = null }: { error?: string | null } & Pick<ReturnType<typeof usePlugged>, 'busy' | 'plug'>) {
  const { at, keys, problem } = useComputer();
  return (
    <>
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
    </>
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

  if (!hub)
    return (
      <Under back={back} title="USB">
        <NoHub busy={busy} plug={plug} />
      </Under>
    );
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
