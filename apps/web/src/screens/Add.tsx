// The steps of Add: what it is, the first way to it, and what that way needs. A device that is there already gets another
// way with the same steps, from the second one on.
import type { DriverKind } from '@concurrent/core';
import { useEffect, useState } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { canPlug, computer } from '../cable/computer';
import { has } from '../cable/match';
import { band, canUseBand } from '../control/heart';
import { inApp } from '../control/notice';
import { installed } from '../control/update';
import { BRIDGE, OPENSHOCK_APP, providerName, wayLabel } from '../ui/format';
import { t } from '../ui/language';
import { useHere } from '../ui/leave';
import { Failure, Loading } from '../ui/notice';
import { Row } from '../ui/row';
import { type Back, hrefTo, Under } from '../ui/screen';
import { CodeForm } from './Welcome';
import { ConnectHub } from './ConnectHub';
import { HubWifi, useHasHub } from './HubWifi';
import { Setup, type Done } from './Setup';

const ADD = t('Añadir', 'Add');
/** The first Android app that takes a hub with each firmware on its USB. One that somebody built does not say which it is. */
const CABLE_APP: Record<DriverKind, number> = { pishock: 19, openshock: 21 };

const onPhone = (kind: DriverKind) => inApp() && (installed()?.revision ?? Infinity) >= CABLE_APP[kind];
const canUsb = (api: ApiClient, kind: DriverKind) => api.kind === 'http' && (canPlug() || onPhone(kind));

type Way = { at: string; label: string };
/** The ways that a hub with this firmware can have from here. A device only gets those that it lacks. `hub` is that some hub can have this server as its own. */
export function waysFor(api: ApiClient, kind: DriverKind, device?: Device, hub = canPlug()): Way[] {
  const usb = canUsb(api, kind) && !(device && computer.keys.some((key) => key.device === device.id));
  const account = !device || !has(device, 'wifi');
  return [
    ...(account && hub && kind === 'openshock' && api.kind === 'http' ? [{ at: 'hub', label: BRIDGE }] : []),
    ...(usb ? [{ at: 'usb', label: wayLabel.usb }] : []),
    ...(!account ? [] : kind === 'pishock' ? [{ at: 'wifi', label: wayLabel.wifi }] : [{ at: 'wifi', label: OPENSHOCK_APP }, { at: 'server', label: t('Otro servidor', 'Another server') }]),
  ];
}
/** With one way there is nothing to choose, so its step comes at once. */
export const waysHref = (base: readonly string[], ways: readonly Way[]) => hrefTo(...base, ...(ways.length === 1 ? [ways[0]!.at] : []));

/** `at` is what comes after `#/devices/add`. */
export function Add({ api, userId, at, back, onDone, onBand }: { api: ApiClient; userId: string; at: readonly string[]; back: Back; onDone: Done; onBand: () => void }) {
  const base = ['devices', 'add'];
  const here = { to: hrefTo(...base), label: ADD };
  const [kind, ...rest] = at;
  if (kind === 'pishock' || kind === 'openshock') return <AddWay key={kind} api={api} userId={userId} base={[...base, kind]} at={rest} back={here} title={providerName[kind]} kind={kind} onDone={onDone} />;
  if (kind === 'band' && canUseBand()) return <AddBand back={here} onDone={onBand} />;
  if (kind === 'invitation')
    return (
      <Under class="setup" back={here} title={t('Invitación', 'Invitation')}>
        <CodeForm />
      </Under>
    );
  return (
    <Under back={back} title={ADD}>
      <div class="rows">
        {(['pishock', 'openshock'] as const).map((one) => (
          <Row key={one} to={waysHref([...base, one], waysFor(api, one))} title={providerName[one]} />
        ))}
        {canUseBand() && <Row to={hrefTo(...base, 'band')} title={t('Pulsera', 'Band')} />}
        <Row to={hrefTo(...base, 'invitation')} title={t('Invitación', 'Invitation')} />
      </div>
    </Under>
  );
}

type AddWayProps = { api: ApiClient; userId: string; base: readonly string[]; at: readonly string[]; back: Back; title: string; kind: DriverKind; device?: Device | undefined; onDone: Done };
/** The way, and what it needs. */
export function AddWay({ api, userId, base, at, back, title, kind, device, onDone }: AddWayProps) {
  const [asked, ...rest] = at;
  // The one that is being added is there by the time that its step ends.
  const [all] = useState(() => waysFor(api, kind, device, true));
  const hasHub = useHasHub(api, device, !canPlug() && all.some((one) => one.at === 'hub'));
  const ways = all.filter((one) => one.at !== 'hub' || canPlug() || hasHub);
  const way = all.find((one) => one.at === asked);
  // It has all of them already, so there is nothing to add.
  useEffect(() => void (ways.length || location.replace(back.to)), []);
  const above = ways.length === 1 ? back : { to: hrefTo(...base), label: title };
  if (way?.at === 'usb') return canPlug() ? <ConnectHub api={api} back={above} only={device?.id} onDone={onDone} /> : <PlugIntoPhone back={above} />;
  if (way?.at === 'hub') return <HubWifi api={api} base={[...base, way.at]} at={rest} back={above} device={device} onDone={onDone} />;
  if (way)
    return <Setup key={way.at} api={api} userId={userId} base={[...base, way.at]} at={rest} back={above} title={way.label} kind={kind} own={way.at === 'server'} device={device} onDone={onDone} />;
  if (!ways.length) return null;
  return (
    <Under back={back} title={title}>
      {hasHub === null ? (
        // It would come on top of the others, under a finger that is on its way.
        <Loading />
      ) : (
        <div class="rows">
          {ways.map((one) => (
            <Row key={one.at} to={hrefTo(...base, one.at)} title={one.label} />
          ))}
        </div>
      )}
    </Under>
  );
}

/** The Android app has the hub, and a page cannot open its set-up: plugging the hub in does, or the notification of a hub that is there. */
function PlugIntoPhone({ back }: { back: Back }) {
  return (
    <Under back={back} title={wayLabel.usb}>
      <ol class="steps">
        <li>{t('Conecta el hub a este móvil', 'Plug the hub into this phone')}</li>
        <li>{t('Abre su notificación', 'Open its notification')}</li>
      </ol>
    </Under>
  );
}

export function useBand() {
  const [, redraw] = useState({});
  useEffect(() => band.subscribe(() => redraw({})), []);
  return band;
}

function AddBand({ back, onDone }: { back: Back; onDone: () => void }) {
  const { state } = useBand();
  const here = useHere();
  const add = async () => {
    // Whoever went somewhere else meanwhile stays there. The band is in the list all the same.
    if ((await band.add()) && here.current) onDone();
  };
  // The tap that opened this screen is enough for the browser to let somebody pick one.
  useEffect(() => void (navigator.userActivation?.isActive && add()), []);
  const busy = state.link === 'connecting';
  return (
    <Under back={back} title={t('Pulsera', 'Band')}>
      {busy && <Loading text={t('Buscando la pulsera', 'Looking for the band')} />}
      <Failure text={state.problem} />
      <div class="actions">
        <button class="action" disabled={busy} onClick={() => void add()}>
          {t('Conectar', 'Connect')}
        </button>
      </div>
    </Under>
  );
}
