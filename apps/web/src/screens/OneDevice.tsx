// One device of this person: who may use it, the ways to it and its name.
import { grantOn, type ConnectionView, type DeviceKeyView, isOver } from '@concurrent/core';
import { useEffect, useState } from 'preact/hooks';
import { cableKeys, type ApiClient, type Device } from '../api/client';
import { explain } from '../api/errors';
import { useKept, useRead } from '../api/kept';
import { canPlug, computer } from '../cable/computer';
import { has } from '../cable/match';
import { choiceOf, choose, type Choice } from '../control/way';
import { Field, NAMED } from '../ui/field';
import { BRIDGE, NO_NAME, OPENSHOCK_APP, PAUSED, wayLabel } from '../ui/format';
import { Icon } from '../ui/icons';
import { t } from '../ui/language';
import { goUp, useHere } from '../ui/leave';
import { Failure } from '../ui/notice';
import { Row } from '../ui/row';
import { useSaving } from '../ui/saving';
import { type Back, DEVICES, hrefTo, Under } from '../ui/screen';
import { SelectRow } from '../ui/select';
import { ConfirmSheet } from '../ui/sheet';
import { useShell } from '../ui/shell';
import { Switch } from '../ui/switch';
import { EveryoneWarn } from '../ui/warn';
import { AddWay, waysFor, waysHref } from './Add';
import { Ways, waysNote, waysText } from './Devices';
import { AT, useComputer } from './ConnectHub';
import { HubNetwork, NETWORK } from './HubWifi';
import { linkName } from './Link';
import { PairShocker } from './Pair';
import type { Done } from './Setup';

const CONNECTION = t('Conexión', 'Connection');
const NAME = t('Nombre', 'Name');

type Props = {
  api: ApiClient;
  userId: string;
  device: Device;
  /** What comes after this device in the address. */
  at: readonly string[];
  /** The vibration before the shocks of everyone else on all the devices of this person. */
  general: number | null;
  onWarn: (change: { warn: number | null } | { ownWarn: false }) => void;
  /** Reads everything again. False when it could not. */
  onChange: () => Promise<boolean>;
  /** The steps of another way are over. */
  onDone: Done;
  /** All those of this person. */
  devices: readonly Device[];
  /** Its shocker answers. */
  onPaired: () => void;
};

export function OneDevice({ api, userId, device, at, general, onWarn, onChange, onDone, devices, onPaired }: Props) {
  const { toast } = useShell();
  const [deleting, setDeleting] = useState(false);
  const back = { to: hrefTo('devices', device.id), label: device.name };
  if (at[0] === 'connection' && at[1] === 'add')
    return (
      <AddWay
        api={api}
        userId={userId}
        base={['devices', device.id, 'connection', 'add']}
        at={at.slice(2)}
        back={{ to: hrefTo('devices', device.id, 'connection'), label: CONNECTION }}
        title={t('Añadir', 'Add')}
        kind={device.kind}
        device={device}
        onDone={onDone}
      />
    );
  if (at[0] === 'connection' && at[1] === 'pair' && canPair(device))
    return <PairShocker api={api} device={device} devices={devices} back={{ to: hrefTo('devices', device.id, 'connection'), label: CONNECTION }} onDone={() => (toast(t('Emparejado', 'Paired')), onPaired())} />;
  if (at[0] === 'connection' && at[1] === 'network' && hubWay(device) && canPlug())
    return <HubNetwork api={api} device={device} back={{ to: hrefTo('devices', device.id, 'connection'), label: CONNECTION }} onDone={() => (toast(t('Guardado', 'Saved')), goUp(hrefTo('devices', device.id, 'connection')), void onChange())} />;
  if (at[0] === 'connection') return <Connection api={api} device={device} back={back} onChange={onChange} />;
  if (at[0] === 'name') return <Rename api={api} device={device} back={back} onChange={onChange} />;
  return (
    <Under back={DEVICES} title={device.name} edit={{ to: hrefTo('devices', device.id, 'name'), label: t('Cambiar el nombre', 'Change the name') }}>
      <div class="rows">
        <People api={api} device={device} />
        <EveryoneWarn value={device.warn} general={{ value: general, on: !device.ownWarn, use: () => onWarn({ ownWarn: false }) }} onChange={(warn) => onWarn({ warn })} />
        <Row to={hrefTo('devices', device.id, 'connection')} title={CONNECTION} note={waysNote(device)} end={<Ways device={device} />} />
      </div>
      <div class="actions">
        <button class="plain error" onClick={() => setDeleting(true)}>
          {t('Eliminar', 'Delete')}
        </button>
      </div>
      {deleting && (
        <ConfirmSheet
          title={t(`Eliminar ${device.name}`, `Delete ${device.name}`)}
          text={t('Se para y se borra. Quien hayas invitado pierde el acceso.', 'It stops and is deleted. Everyone you invited loses access.')}
          action={t('Eliminar', 'Delete')}
          run={async (force) => {
            await api.deleteDevice(device.id, force);
            // The key of this computer went with it.
            await computer.turnOff(computer.keys.filter((key) => key.device === device.id));
          }}
          onDone={() => {
            setDeleting(false);
            toast(t('Hecho', 'Done'));
            goUp(DEVICES.to);
            void onChange();
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </Under>
  );
}

/** Its Wi-Fi is a hub that has this server as its own. */
const hubWay = ({ ways }: Device) => ways.some(({ hub }) => hub);
/** With an account next to it, the account says how its shocker is called. */
export const canPair = (device: Device) => device.kind === 'openshock' && (hubWay(device) || (has(device, 'usb') && !has(device, 'wifi')));

const SHOWN = 3;
/** Who may use it, public links too. What they may do is in Access. */
function People({ api, device }: { api: ApiClient; device: Device }) {
  const { read, error, load } = useRead(api, `who/${device.spaceId}`, async () => {
    const [people, links] = await Promise.all([api.people(device.spaceId), api.links(device.spaceId)]);
    return { people, links };
  });
  useEffect(() => void load(), [api, device]);
  const all = read && [
    ...read.people.flatMap(({ kind, name, devices }) => {
      const grant = kind === 'member' && devices.find((one) => one.deviceId === device.id)?.grant;
      return grant ? [{ name: name ?? NO_NAME, grant }] : [];
    }),
    ...read.links.filter(({ kind, devices }) => kind === 'guest' && devices.includes(device.id)).map((link) => ({ name: linkName(link), grant: grantOn(link, device.id) })),
  ];
  const here = all?.flatMap(({ name, grant }) => {
    if (isOver(grant)) return [];
    return [grant.paused ? `${name} (${PAUSED.toLowerCase()})` : name];
  });
  const more = here && here.length - SHOWN;
  const who = here && ([...here.slice(0, SHOWN), ...(more! > 0 ? [t(`${more} más`, `${more} more`)] : [])].join(', ') || t('Nadie', 'Nobody'));
  const note = !error && who && (device.paused && here.length ? `${PAUSED} · ${who}` : who);
  return <Row to={hrefTo('access')} title={t('Personas', 'People')} {...(note && { note })} />;
}

function Rename({ api, device, back, onChange }: Pick<Props, 'api' | 'device' | 'onChange'> & { back: Back }) {
  const { toast } = useShell();
  const here = useHere();
  const [name, setName] = useState(device.name);
  const { busy, error, run } = useSaving();
  const next = name.trim();
  return (
    <Under class="setup" back={back} title={NAME}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.updateDevice(device.id, { name: next });
            await onChange();
            toast(t('Guardado', 'Saved'));
            if (here.current) goUp(back.to);
          });
        }}
      >
        <Field {...NAMED} aria-labelledby="under-title" value={name} onInput={setName} />
        <Failure text={error} />
        <button class="action big" type="submit" disabled={busy || !next || next === device.name}>
          {t('Guardar', 'Save')}
        </button>
      </form>
    </Under>
  );
}

const FAILOVER = t('Cambiar si falla', 'Switch if it fails');
const AUTOMATIC = t('Automática', 'Automatic');

/** The ways to it, and which one goes first for whoever is looking. */
function Connection({ api, device, back, onChange }: Pick<Props, 'api' | 'device' | 'onChange'> & { back: Back }) {
  const { toast } = useShell();
  const { keys: mine, problem } = useComputer();
  const [read, setRead] = useKept<{ cables: DeviceKeyView[]; accounts: ConnectionView[] }>(api, `connection/${device.id}`);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [, redraw] = useState({});
  const load = async () => {
    try {
      const [cables, accounts] = await Promise.all([cableKeys(api, device.id), api.connections(device.spaceId)]);
      setRead({ cables, accounts });
      setError('');
    } catch (e) {
      setError(explain(e));
    }
  };
  useEffect(() => void load(), [api, device]);
  const wifi = device.ways.find(({ way }) => way === 'wifi');
  const account = read?.accounts.find((one) => one.deviceIds.includes(device.id));
  const ways = waysFor(api, device.kind, device);

  const during = async (what: () => Promise<unknown>) => {
    setBusy(true);
    await what();
    setBusy(false);
  };
  const unplug = (key: DeviceKeyView) =>
    during(async () => {
      try {
        const own = mine.filter(({ id }) => id === key.id);
        await (own.length ? computer.turnOff(own, true) : api.revokeKey(device.id, key.id));
        toast(t('Hecho', 'Done'));
      } catch (e) {
        toast(explain(e));
      }
      await Promise.all([onChange(), load()]);
    });
  const choice = choiceOf(device.id);
  const change = (what: Partial<Choice>) => (choose(device.id, { ...choice, ...what }), redraw({}));

  return (
    <Under back={back} title={CONNECTION}>
      <div class="rows">
        {!device.ways.length && <p class="sub pad">{waysText(device)}</p>}
        {read?.cables.map((key) => {
          const own = mine.find(({ id }) => id === key.id);
          const at = own && computer.atOf(own);
          return (
            <Row
              key={key.id}
              lead={<Icon name="usb" class="lead" />}
              title={wayLabel.usb}
              note={
                <>
                  {key.name}
                  {at && (
                    <>
                      {' · '}
                      <span role="status">{AT[at]}</span>
                    </>
                  )}
                </>
              }
              control={
                <>
                  {at === 'out' && (
                    <button class="plain" disabled={busy} onClick={() => void during(() => computer.choose())}>
                      {t('Conectar', 'Connect')}
                    </button>
                  )}
                  <button class="quiet" disabled={busy} onClick={() => void unplug(key)} aria-label={t(`Quitar USB de ${key.name}`, `Remove USB from ${key.name}`)}>
                    {t('Quitar', 'Remove')}
                  </button>
                </>
              }
            />
          );
        })}
        {wifi && (
          <Row
            lead={<Icon name="wifi" class="lead" />}
            title={wayLabel.wifi}
            note={[...(account ? [accountText(account)] : []), ...(wifi.online === false ? [t('Apagado o sin red', 'Off or without network')] : [])].join(' · ')}
            control={
              <button class="quiet" disabled={busy} onClick={() => setRemoving(true)} aria-label={t('Quitar Wi-Fi', 'Remove Wi-Fi')}>
                {t('Quitar', 'Remove')}
              </button>
            }
          />
        )}
      </div>
      {device.ways.length > 1 && (
        <div class="rows apart">
          <SelectRow class="row" title={t('Preferida', 'Preferred')} options={[{ value: null, label: AUTOMATIC }, ...device.ways.map(({ way }) => ({ value: way, label: wayLabel[way] }))]} value={choice.way} onPick={(way) => change({ way })} />
          <Row title={FAILOVER} control={<Switch label={FAILOVER} on={choice.failover} onTurn={async (failover) => change({ failover })} />} />
        </div>
      )}
      {canPair(device) && (
        <div class="rows apart">
          <Row to={hrefTo('devices', device.id, 'connection', 'pair')} title={t('Emparejar', 'Pair')} />
          {hubWay(device) && canPlug() && <Row to={hrefTo('devices', device.id, 'connection', 'network')} title={NETWORK} />}
        </div>
      )}
      <Failure text={error || problem} />
      {ways.length > 0 && (
        <div class="actions">
          <a class="action" href={waysHref(['devices', device.id, 'connection', 'add'], ways)}>
            {t('Añadir', 'Add')}
          </a>
        </div>
      )}
      {removing && (
        <ConfirmSheet
          title={t(`Quitar el Wi-Fi de ${device.name}`, `Remove the Wi-Fi of ${device.name}`)}
          {...(!has(device, 'usb') && { text: t('Se para y pasa al simulador.', 'It stops and goes to the simulator.') })}
          action={t('Quitar', 'Remove')}
          run={async (force) => void (await api.unlinkDevice(device.id, force))}
          onDone={() => {
            setRemoving(false);
            toast(t('Hecho', 'Done'));
            void Promise.all([onChange(), load()]);
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </Under>
  );
}

const accountText = ({ kind, server, hub, label }: ConnectionView) => (hub ? `${BRIDGE} · ${label}` : kind === 'pishock' ? label : server ? new URL(server).host : OPENSHOCK_APP);
