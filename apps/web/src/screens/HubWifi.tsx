// The steps of a hub with OpenShock that gets this server as its own: which hub, its Wi-Fi network over USB, and its devices.
import { radioId, type ConnectionView } from '@concurrent/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, type ApiClient, type Device } from '../api/client';
import { explain } from '../api/errors';
import { useRead } from '../api/kept';
import { leave, NewDevices } from '../api/made';
import { canPlug, computer } from '../cable/computer';
import { DeviceError, type Choice } from '../cable/connect';
import { between, toPair } from '../cable/keys';
import { has, newRadio, wasOf, type Radios } from '../cable/match';
import { WifiRun, type OwnHub } from '../cable/wifi';
import { Field } from '../ui/field';
import { BRIDGE, listText } from '../ui/format';
import { t } from '../ui/language';
import { useHere } from '../ui/leave';
import { ANYWAY, Failure, Loading, Problem, UNCONFIRMED } from '../ui/notice';
import { Row } from '../ui/row';
import { type Back, hrefTo, Under } from '../ui/screen';
import { useShell } from '../ui/shell';
import { OpenShockForm, readMine } from './Cable';
import { AT, NoHub, usePlugged } from './ConnectHub';
import type { Done } from './Setup';

export const NETWORK = t('Red Wi-Fi', 'Wi-Fi network');
const CONNECT = t('Conectar', 'Connect');
const CONNECTING = t('Conectando…', 'Connecting…');

type Hubs = { spaceId: string; hubs: ConnectionView[] };
/** The hubs of this person, in the space of a device or in their own. */
async function readHubs(api: ApiClient, device?: Device): Promise<Hubs> {
  const spaceId = device?.spaceId ?? (await api.me().then(({ actor, spaces }) => spaces.find((s) => s.ownerId === actor.id)?.id));
  return { spaceId: spaceId ?? '', hubs: spaceId ? (await api.connections(spaceId)).filter(({ hub }) => hub) : [] };
}
/** Whether there is any, where a new one cannot be made. Null until it is known. One that cannot be read is not there. */
export function useHasHub(api: ApiClient, device: Device | undefined, asks: boolean) {
  const { read, error, load } = useRead(api, `hubs/${device?.spaceId ?? ''}`, () => readHubs(api, device));
  useEffect(() => void (asks && load()), []);
  return asks && !read && !error ? null : !!read?.hubs.length;
}

type Props = {
  api: ApiClient;
  /** Where these steps are, as `devices/add/openshock/hub`, and what comes after. */
  base: readonly string[];
  at: readonly string[];
  back: Back;
  /** The one that gets this way. */
  device?: Device | undefined;
  onDone: Done;
};
export function HubWifi({ api, base, at: [step], back, device, onDone }: Props) {
  const above = { to: hrefTo(...base), label: BRIDGE };
  // The hub is there by then, so going back does not lead to its cable again.
  const joined = ({ id }: OwnHub) => location.replace(hrefTo(...base, id));
  if (step === 'new' && canPlug()) return <Join api={api} back={above} spaceId={device?.spaceId} onJoined={joined} />;
  if (step && step !== 'new') return <OnHub key={step} api={api} id={step} back={above} device={device} onDone={onDone} />;
  return <Which api={api} base={base} back={back} device={device} onJoined={joined} />;
}

/** The hubs that there are. Without any, the first one comes at once. */
function Which({ api, base, back, device, onJoined }: Pick<Props, 'api' | 'base' | 'back' | 'device'> & { onJoined: (hub: OwnHub) => void }) {
  const { toast } = useShell();
  const [read, setRead] = useState<(Hubs & { devices: Device[]; isD80: boolean }) | null>(null);
  const [online, setOnline] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setError('');
    try {
      const [all, devices, radio] = await Promise.all([readHubs(api, device), api.devices(), device && api.radio(device.id)]);
      // A hub does not take this kind from its server.
      setRead({ ...all, devices, isD80: radio?.model === 'd80' });
      // One that does not answer takes a while to say so.
      for (const { id } of all.hubs) void api.hubView(all.spaceId, id).then((view) => setOnline((known) => ({ ...known, [id]: view.online })), () => {});
    } catch (e) {
      setError(explain(e));
    }
  };
  useEffect(() => void load(), []);
  const none = read?.hubs.length === 0;
  useEffect(() => void (none && !canPlug() && location.replace(back.to)), [none]);
  /** Nothing uses it, so nothing is disconnected. */
  const remove = async (id: string) => {
    setBusy(true);
    try {
      await api.deleteConnection(read!.spaceId, id);
      toast(t('Hecho', 'Done'));
    } catch (e) {
      toast(explain(e));
    }
    await load();
    setBusy(false);
  };

  if (none && !read.isD80) return canPlug() ? <Join api={api} back={back} spaceId={device?.spaceId} onJoined={onJoined} /> : null;
  return (
    <Under class="setup" back={back} title={BRIDGE}>
      {!read ? (
        error ? <Problem text={error} run={load} /> : <Loading />
      ) : read.isD80 ? (
        <Failure text={ONLY_USB} />
      ) : (
        <div class="rows">
          {read.hubs.map(({ id, label, deviceIds }) => {
            const names = read.devices.filter((d) => deviceIds.includes(d.id)).map((d) => d.name);
            return (
              <Row
                key={id}
                title={label}
                note={[...(id in online ? [online[id] ? AT.on : AT.offline] : []), names.length ? listText(names) : t('Sin aparatos', 'No devices')].join(' · ')}
                to={hrefTo(...base, id)}
                control={
                  deviceIds.length === 0 && (
                    <button class="quiet" disabled={busy} onClick={() => void remove(id)} aria-label={t(`Quitar ${label}`, `Remove ${label}`)}>
                      {t('Quitar', 'Remove')}
                    </button>
                  )
                }
              />
            );
          })}
          {canPlug() && (
            <Row
              title={t('Otro hub', 'Another hub')}
              end={
                <span class="arrow" aria-hidden="true">
                  +
                </span>
              }
              opens={false}
              to={hrefTo(...base, 'new')}
            />
          )}
        </div>
      )}
    </Under>
  );
}
const ONLY_USB = t('Un D80 solo funciona por USB.', 'A D80 only works over USB.');

type JoinProps = {
  api: ApiClient;
  back: Back;
  /** The one that gets another network. Without it a new one is made. */
  hub?: OwnHub;
  /** Where a new one goes. */
  spaceId?: string | undefined;
  onJoined: (hub: OwnHub) => void;
};
/** The network of the hub that is on the USB of this computer. What is typed is only here, until the hub has it. */
function Join({ api, back, hub: known, spaceId, onJoined }: JoinProps) {
  const { hub, busy, plug } = usePlugged();
  const run = useRef(new WifiRun(api, computer, known ?? null, spaceId)).current;
  const here = useHere();
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => leave(run.undo()), []);
  const join = async (e: Event) => {
    e.preventDefault();
    setJoining(true);
    setError('');
    try {
      const joined = await run.join(hub!.name, { ssid, password });
      if (joined && here.current) onJoined(joined);
    } catch (e) {
      setError(explain(e));
    }
    setJoining(false);
  };
  // It goes away and comes back in the middle of it.
  if (!hub && !joining) return <NoHub class="setup" back={back} title={BRIDGE} busy={busy} plug={plug} error={error} />;
  if (hub?.firmware === 'pishock')
    return (
      <Under class="setup" back={back} title={BRIDGE}>
        <Problem text={t('Este hub tiene el firmware de PiShock.', 'This hub has PiShock firmware.')} label={t('Elegir otro', 'Choose another one')} busy={busy} run={() => void plug(true)} />
      </Under>
    );
  return (
    <Under class="setup" back={back} title={BRIDGE}>
      <form onSubmit={join} autoComplete="off">
        <Field label={NETWORK} required maxLength={32} autoCapitalize="none" spellcheck={false} disabled={joining} value={ssid} onInput={setSsid} />
        <Field label={t('Contraseña', 'Password')} secret maxLength={64} autoComplete="new-password" disabled={joining} value={password} onInput={setPassword} />
        <Failure text={error} />
        <button class="action big" type="submit" disabled={joining}>
          {joining ? CONNECTING : CONNECT}
        </button>
      </form>
    </Under>
  );
}

type OnHubProps = Pick<Props, 'api' | 'back' | 'device' | 'onDone'> & { id: string };
/** The devices whose shockers are on this hub. It does not know them, and is told the number of each. */
function OnHub({ api, id, back, device, onDone }: OnHubProps) {
  const [read, setRead] = useState<{ spaceId: string; label: string; devices: Device[]; radios: Radios } | null>(null);
  /** Of the device that these steps are about. Its number stays the same from one try to the next. */
  const [mine, setMine] = useState<Choice | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** What waits for a yes, because a device did not confirm its stop. */
  const [unconfirmed, setUnconfirmed] = useState<Choice[] | null>(null);
  const made = useRef(new NewDevices(api)).current;
  /** The ones that are on it by now, for whoever tries again. */
  const done = useRef(new Map<string, string>()).current;
  const here = useHere();
  const running = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => () => leave(running.current.then(() => made.undo())), []);

  const link = async (choices: Choice[], force = false) => {
    setBusy(true);
    setError('');
    setUnconfirmed(null);
    try {
      for (const { device: known, name, shocker, model, fresh } of choices) {
        const what = `${model} ${shocker}`;
        if (done.has(what)) continue;
        try {
          const to = known ?? (await made.make(what, { name, kind: 'openshock' }));
          if (!here.current) return;
          await api.linkDevice(to, { connectionId: id, remoteId: radioId({ shocker, model: model! }) }, force);
          made.keep(what);
          done.set(what, to);
          between.write(to, null);
          if (fresh) toPair.add(to);
        } catch (e) {
          throw new DeviceError(name ?? (device ?? read!.devices.find((d) => d.id === known)!).name, e);
        }
      }
      await onDone(choices.map(({ shocker, model }) => done.get(`${model} ${shocker}`)!), choices.some(({ name }) => name !== undefined), () => here.current);
    } catch (e) {
      if (e instanceof DeviceError && e.cause instanceof ApiError && e.cause.code === 'stop_unconfirmed') setUnconfirmed(choices);
      else setError(explain(e));
      setBusy(false);
    }
  };
  const connect = (choices: Choice[], force?: boolean) => void (running.current = link(choices, force));

  const load = async () => {
    setError('');
    try {
      const [{ spaceId, hubs }, all] = await Promise.all([readHubs(api, device), readMine(api)]);
      const hub = hubs.find((one) => one.id === id);
      const said = device && all.radios[device.id];
      // Somebody kept the address. The first step says what there is.
      if (!hub || said?.model === 'd80') return void (here.current && location.replace(back.to));
      setRead({ spaceId, label: hub.label, ...all });
      if (!device) return;
      // What this browser wrote down when its hub changed its firmware.
      const was = wasOf(between.read(), device);
      const radio = said ?? (was?.model && was.model !== 'd80' ? { shocker: was.shocker, model: was.model } : null);
      const choice: Choice = { device: device.id, ...(radio ?? newRadio(all.devices.map((d) => d.shocker))), fresh: !radio };
      setMine(choice);
      if (here.current) connect([choice]);
    } catch (e) {
      setError(explain(e));
    }
  };
  useEffect(() => void load(), []);

  const asks = unconfirmed && <Problem text={UNCONFIRMED} label={ANYWAY} danger busy={busy} run={() => connect(unconfirmed, true)} />;
  const title = read?.label ?? BRIDGE;
  if (!read || device)
    return (
      <Under class="setup" back={back} title={title}>
        {asks || (error ? <Problem text={error} run={() => (mine ? connect([mine]) : void load())} /> : <Loading text={mine ? CONNECTING : undefined} />)}
      </Under>
    );

  /** On the USB of this computer, so their hub is most likely this one. */
  const isPlugged = computer.at !== 'out' && computer.at !== 'elsewhere';
  const plugged = read.devices.flatMap((d): Choice[] => {
    const radio = read.radios[d.id];
    const isHere = isPlugged && computer.keys.some((key) => key.device === d.id);
    return isHere && d.spaceId === read.spaceId && radio && radio.model !== 'd80' && !has(d, 'wifi') ? [{ device: d.id, ...radio }] : [];
  });
  return (
    <Under class="setup" back={back} title={title}>
      <OpenShockForm plan={{ ask: [], flashed: [], here: [] }} devices={read.devices} was={{}} busy={busy} along={plugged} action={CONNECT} onConnect={(choices) => connect(choices)}>
        {asks}
        <Failure text={error} />
      </OpenShockForm>
    </Under>
  );
}

/** Another network for the hub of a device. */
export function HubNetwork({ api, device, back, onDone }: { api: ApiClient; device: Device; back: Back; onDone: () => void }) {
  const [hub, setHub] = useState<OwnHub | null>(null);
  const [error, setError] = useState('');
  const load = async () => {
    setError('');
    try {
      const { spaceId, hubs } = await readHubs(api, device);
      const its = hubs.find(({ deviceIds }) => deviceIds.includes(device.id));
      if (its) setHub({ spaceId, id: its.id, label: its.label });
      else location.replace(back.to);
    } catch (e) {
      setError(explain(e));
    }
  };
  useEffect(() => void load(), []);
  if (hub) return <Join api={api} back={back} hub={hub} onJoined={onDone} />;
  return (
    <Under class="setup" back={back} title={BRIDGE}>
      {error ? <Problem text={error} run={load} /> : <Loading />}
    </Under>
  );
}
