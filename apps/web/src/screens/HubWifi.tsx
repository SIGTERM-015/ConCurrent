// The steps of a hub with OpenShock that gets this server as its own: which hub, its Wi-Fi networks over USB, and its devices.
import { radioId, type ConnectionView } from '@concurrent/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, type ApiClient, type Device } from '../api/client';
import { explain } from '../api/errors';
import { leave, NewDevices } from '../api/made';
import { canPlug, computer } from '../cable/computer';
import { DeviceError, type Choice } from '../cable/connect';
import { between, toPair } from '../cable/keys';
import { has, newRadio, wasOf, type Radios } from '../cable/match';
import { comes, networksOf, WifiRun, type Network, type OwnHub } from '../cable/wifi';
import { canSetUp, fromApp, inApp, setUpWifi, waitForHub } from '../control/notice';
import { findUpdate, type Update } from '../control/update';
import { BRIDGE, listText } from '../ui/format';
import { t } from '../ui/language';
import { useHere } from '../ui/leave';
import { ANYWAY, Failure, Loading, Problem, UNCONFIRMED } from '../ui/notice';
import { Row } from '../ui/row';
import { type Back, hrefTo, Under } from '../ui/screen';
import { useShell } from '../ui/shell';
import { OpenShockForm, readMine } from './Cable';
import { AT, NoHub, usePlugged } from './ConnectHub';
import { CONNECT, CONNECTING, IS_PISHOCK, Networks, PLUG_IN } from './Networks';
import type { Done } from './Setup';

export const NETWORKS = t('Redes Wi-Fi', 'Wi-Fi networks');

type Hubs = { spaceId: string; hubs: ConnectionView[] };
/** The hubs of this person, in the space of a device or in their own. */
async function readHubs(api: ApiClient, device?: Device): Promise<Hubs> {
  const spaceId = device?.spaceId ?? (await api.me().then(({ actor, spaces }) => spaces.find((s) => s.ownerId === actor.id)?.id));
  return { spaceId: spaceId ?? '', hubs: spaceId ? (await api.connections(spaceId)).filter(({ hub }) => hub) : [] };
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
  const [arrives, setArrives] = useState(fromApp.hub);
  // The hub is there by then, so going back does not lead to its cable again.
  const joined = ({ id }: OwnHub) => location.replace(hrefTo(...base, id));
  if (step === 'new') return <Join api={api} back={above} device={device} after={(id) => hrefTo(...base, id)} onJoined={joined} />;
  if (step && step === arrives) return <Arriving api={api} id={step} back={above} device={device} after={(id) => hrefTo(...base, id)} onJoined={() => setArrives(null)} />;
  if (step) return <OnHub key={step} api={api} id={step} back={above} device={device} onDone={onDone} />;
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

  if (none && !read.isD80) return <Join api={api} back={back} device={device} after={(id) => hrefTo(...base, id)} onJoined={onJoined} />;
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
        </div>
      )}
    </Under>
  );
}
/** Where to get it. */
const ANDROID_APP = 'https://docs.concurrent.sigterm.vodka/nightly/guide/android/';
const ONLY_USB = t('Un D80 solo funciona por USB.', 'A D80 only works over USB.');

type JoinProps = Pick<Props, 'api' | 'back' | 'device'> & {
  /** The one that gets other networks. Without it a new one is made. */
  hub?: OwnHub;
  /** Where the steps go on after the Android app did this one. */
  after: (hub: string) => string;
  onJoined: (hub: OwnHub) => void;
};
/** The networks of a hub, over the cable of whatever this page is open on. */
function Join(props: JoinProps) {
  const [run] = useState(() => new WifiRun(props.api, props.hub ?? null, props.device?.spaceId));
  useEffect(() => () => leave(run.undo()), []);
  const Way = canPlug() ? JoinHere : canSetUp() ? JoinInApp : Elsewhere;
  return (
    <Under class="setup" back={props.back} title={BRIDGE}>
      <Way run={run} {...props} />
    </Under>
  );
}
type WayProps = JoinProps & { run: WifiRun };

/** On the USB of this computer. */
function JoinHere({ run, onJoined }: WayProps) {
  const { hub, busy, plug } = usePlugged();
  const here = useHere();
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');
  const join = async (networks: Network[]) => {
    setJoining(true);
    setError('');
    try {
      const joined = await run.join(computer, hub!.name, networks);
      if (joined && here.current) onJoined(joined);
    } catch (e) {
      setError(explain(e));
    }
    setJoining(false);
  };
  if (hub?.firmware === 'pishock') return <Problem text={IS_PISHOCK} label={t('Elegir otro', 'Choose another one')} busy={busy} run={() => void plug(true)} />;
  // It goes away and comes back in the middle of it.
  const isHere = hub !== null || joining;
  return (
    <>
      {!isHere && <NoHub busy={busy} plug={plug} error={error} />}
      <Networks here={isHere} read={() => networksOf(computer.talk)} joining={joining} error={error} onConnect={(networks) => void join(networks)} />
    </>
  );
}

/** On the USB of this phone, which the Android app has. It gets the secret of the hub and asks for the networks itself. */
function JoinInApp({ run, hub, after }: WayProps) {
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const load = async () => {
    setError('');
    try {
      const made = await run.give('Hub');
      if (made) setLink(setUpWifi(made.hub.id, made.secret, after(made.hub.id).slice(1))!);
    } catch (e) {
      setError(explain(e));
    }
  };
  // Another page makes another one, and not the choice between this one and that.
  useEffect(() => waitForHub(hub ? location.hash : after('new')), []);
  useEffect(() => void load(), []);
  if (error) return <Problem text={error} run={() => void load()} />;
  return (
    <>
      <p class="sub pad">{PLUG_IN}</p>
      {link ? (
        // Chrome only opens an app from a tap on a link.
        <a class="action big" href={link}>
          {CONNECT}
        </a>
      ) : (
        <Loading />
      )}
    </>
  );
}

/** A browser that reaches no cable, or an app from before it could do this. */
function Elsewhere() {
  const [update, setUpdate] = useState<Update | null>(null);
  useEffect(() => void findUpdate().then(setUpdate, console.error), []);
  if (inApp())
    return (
      <>
        <p class="sub pad">{t('Hace falta la última versión de la app.', 'This needs the latest version of the app.')}</p>
        {update && (
          <div class="actions">
            <a class="action" href={update.url}>
              {t('Descargar', 'Download')}
            </a>
          </div>
        )}
      </>
    );
  return (
    <>
      <p class="sub pad">{t('Hace falta la app de Android, o Chrome o Edge en un ordenador.', 'This needs the Android app, or Chrome or Edge on a computer.')}</p>
      <div class="actions">
        <a class="action" href={ANDROID_APP}>
          {t('App de Android', 'Android app')}
        </a>
      </div>
    </>
  );
}

/** The Android app gave it its networks, and it is on its way to the server. */
function Arriving({ id, ...props }: Omit<JoinProps, 'hub' | 'onJoined'> & { id: string; onJoined: () => void }) {
  const { api, device, back, onJoined } = props;
  const [error, setError] = useState('');
  const [mine, setMine] = useState<OwnHub | null>(null);
  /** With other networks, because it did not come with those. */
  const [again, setAgain] = useState(false);
  const here = useHere();
  const load = async () => {
    setError('');
    try {
      const { spaceId, hubs } = await readHubs(api, device);
      const hub = hubs.find((one) => one.id === id);
      if (hub) {
        const own = { spaceId, id, label: hub.label };
        setMine(own);
        if (!(await comes(api, own, () => !here.current, async () => t('El hub no ha llegado al servidor.', 'The hub did not reach the server.')))) return;
      }
      fromApp.hub = null;
      onJoined();
    } catch (e) {
      setError(explain(e));
    }
  };
  useEffect(() => void load(), []);
  if (again && mine) return <Join {...props} hub={mine} />;
  return (
    <Under class="setup" back={back} title={BRIDGE}>
      {error ? (
        <Problem text={error} run={() => void load()}>
          {mine && (
            <button class="plain" onClick={() => setAgain(true)}>
              {NETWORKS}
            </button>
          )}
        </Problem>
      ) : (
        <Loading text={CONNECTING} />
      )}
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

  /** On the USB of this computer or phone, so their hub is most likely this one. */
  const isPlugged = computer.at !== 'out' && computer.at !== 'elsewhere';
  const plugged = read.devices.flatMap((d): Choice[] => {
    const radio = read.radios[d.id];
    const isHere = fromApp.devices.includes(d.id) || (isPlugged && computer.keys.some((key) => key.device === d.id));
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

/** Other networks for the hub of a device. */
export function HubNetworks({ api, device, back, onDone }: { api: ApiClient; device: Device; back: Back; onDone: () => void }) {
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
  const after = () => hrefTo('devices', device.id, 'connection', 'network');
  if (hub && hub.id === fromApp.hub) return <Arriving api={api} id={hub.id} device={device} back={back} after={after} onJoined={onDone} />;
  if (hub) return <Join api={api} back={back} device={device} hub={hub} after={after} onJoined={onDone} />;
  return (
    <Under class="setup" back={back} title={BRIDGE}>
      {error ? <Problem text={error} run={load} /> : <Loading />}
    </Under>
  );
}
