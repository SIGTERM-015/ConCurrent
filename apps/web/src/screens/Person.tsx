// One person: what they may do in general, and on each device of the owner.
import { isOver, type Grant, type PersonView } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { ApiError, type ApiClient, type Device } from '../api/client';
import { explain } from '../api/errors';
import { listText, NO_NAME, PAUSED } from '../ui/format';
import { t } from '../ui/language';
import { goUp, useHere } from '../ui/leave';
import { May } from '../ui/modes';
import { Row } from '../ui/row';
import { ACCESS, hrefTo, Under } from '../ui/screen';
import { ConfirmSheet } from '../ui/sheet';
import { useShell } from '../ui/shell';
import { Switch } from '../ui/switch';
import { ruleOf } from '../ui/warn';
import { devicesText, Editor, GENERAL, GENERAL_TITLE, heldText, SAVED, type Level } from './Permissions';
import { summary } from './summary';

type OnDevice = PersonView['devices'][number];
/** Someone in one space or more of the same owner. Each space has its devices and its general permission. */
export type Who = Pick<PersonView, 'userId' | 'name' | 'kind' | 'reachable'> & { spaces: Array<{ spaceId: string; grant: Grant | null; devices: OnDevice[] }> };

/** What somebody, or some program, may do on one device. */
type Allowed = Pick<OnDevice, 'deviceId' | 'grant'>;
export const onOf = (who: Who) => who.spaces.flatMap((space) => space.devices);

export const nameOf = ({ name, kind }: Pick<Who, 'name' | 'kind'>) => name ?? (kind === 'webhook' ? 'Webhook' : NO_NAME);

/** What is out of the ordinary: where they may not right now and, when it is not on all of them, where they may. */
export function whereText(on: readonly Allowed[], devices: readonly Device[]) {
  // Whether they alone or everyone is held back is the same for them.
  const which = (is: (grant: Grant) => boolean) => devices.filter((d) => on.some((one) => one.deviceId === d.id && is(d.paused ? { ...one.grant, paused: true } : one.grant)));
  const sends = ({ vibrate, sound, shock, maxIntensity }: Grant) => (vibrate || sound || shock) && maxIntensity > 0;
  const groups = [
    ['', which((grant) => !grant.paused && !isOver(grant) && sends(grant))],
    [t('Solo mirar: ', 'View only: '), which((grant) => !grant.paused && !isOver(grant) && !sends(grant))],
    [`${PAUSED}: `, which((grant) => !!grant.paused && !isOver(grant))],
    [t('Caducado: ', 'Expired: '), which(isOver)],
  ] as const;
  if (!on.length) return t('Ningún aparato', 'No devices');
  return groups.flatMap(([label, some]) => (some.length === devices.length ? [label.replace(': ', '')] : some.length ? [label + devicesText(some, devices)] : [])).join(' · ');
}

/** What they may do at this moment, on each device where they may. */
export const mayNow = (on: readonly Allowed[], devices: readonly Device[]) =>
  on.flatMap(({ deviceId, grant }) => (grant.paused || isOver(grant) || devices.find((d) => d.id === deviceId)?.paused !== false ? [] : [grant]));
/** The same in words. */
export const nowText = (grants: readonly Grant[]) => [...new Set(grants.map((grant) => summary({ grant })))].join('. ');

type Props = {
  api: ApiClient;
  who: Who;
  /** All the devices of the owner. */
  devices: readonly Device[];
  /** What comes after this person in the address: a device, or `general` and the space. */
  at: readonly string[];
  /** Reads them again. It fails when they are gone. */
  fresh: () => Promise<Who>;
  /** Reads everything again. */
  onChanged: () => Promise<void>;
  /** In the place of what is on screen when it could not be read again. What somebody is writing stays: it is read before it is saved. */
  problem: ComponentChildren;
};

export function Person({ api, who, devices, at, fresh, onChanged, problem }: Props) {
  const { toast } = useShell();
  const [removing, setRemoving] = useState(false);
  const here = useHere();
  const { userId } = who;
  const name = nameOf(who);
  const up = hrefTo('access', 'person', userId);
  const back = { to: up, label: name };
  const write = async (what: Promise<unknown>) => {
    await what;
    toast(SAVED);
    await onChanged();
  };

  const general = who.kind !== 'webhook' && at[0] === 'general' && who.spaces.find(({ spaceId }) => spaceId === at[1]);
  if (general) {
    const { spaceId } = general;
    const inSpace = devices.filter((d) => d.spaceId === spaceId);
    const levelOf = (who: Who): Level => {
      const space = who.spaces.find((one) => one.spaceId === spaceId);
      const followed = (space?.devices ?? []).filter(({ own }) => !own);
      return {
        now: space?.grant ?? null,
        changes: (next) =>
          inSpace.flatMap((d) => {
            const now = followed.find(({ deviceId }) => deviceId === d.id)?.grant;
            return now ? [{ name: d.name, now, next: { ...next, paused: now.paused } }] : [];
          }),
        save: (grant) => write(api.updateGeneral(spaceId, userId, grant)),
      };
    };
    const follow = inSpace.filter((d) => general.devices.some((one) => one.deviceId === d.id && !one.own));
    return <Editor key="general" back={back} title={GENERAL_TITLE} level={levelOf(who)} fresh={async () => levelOf(await fresh())} everyone={ruleOf(follow.length ? follow : inSpace)} />;
  }

  // A webhook is for one device, and has nothing else to show.
  const device = devices.find((d) => d.id === (who.kind === 'webhook' ? who.spaces[0]?.devices[0]?.deviceId : at[0]));
  if (device && who.spaces.some(({ spaceId }) => spaceId === device.spaceId)) {
    const on = (who: Who) => {
      const space = who.spaces.find(({ spaceId }) => spaceId === device.spaceId);
      return { general: space?.grant, here: space?.devices.find((one) => one.deviceId === device.id) };
    };
    const levelOf = (who: Who): Level => {
      const { general, here } = on(who);
      return {
        now: here?.grant ?? null,
        save: (grant) => write(api.updateGrant(device.id, userId, grant)),
        general: general && { grant: general, use: () => write(api.changeGrant(device.id, userId, { own: false })) },
      };
    };
    return (
      <Editor
        key={device.id}
        back={who.kind === 'webhook' ? ACCESS : back}
        title={who.kind === 'webhook' ? name : device.name}
        level={levelOf(who)}
        fresh={async () => levelOf(await fresh())}
        follows={on(who).here?.own === false}
        everyone={ruleOf([device])}
        webhook={who.kind === 'webhook'}
      />
    );
  }

  /** Off keeps what they may do as it is. On, where they had nothing, is the general permission, also while they are off everywhere else. */
  const turn = async (deviceId: string, on: boolean, had: boolean) => {
    await api.changeGrant(deviceId, userId, had ? { paused: !on } : { own: false, paused: false }).catch((e) => toast(explain(e)));
    await onChanged();
  };
  const told = onOf(who).flatMap((one) => {
    const d = devices.find(({ id }) => id === one.deviceId);
    return d ? [{ ...one, device: d }] : [];
  });

  if (problem)
    return (
      <Under class="people" back={ACCESS} title={name}>
        {problem}
      </Under>
    );
  if (at[0] === 'tell' && told.length > 0)
    return (
      <Under class="people" back={back} title={TELL}>
        <div class="rows">
          {told.map((one) => (
            <Row
              key={one.deviceId}
              title={one.device.name}
              note={one.told && answerText(one, who.reachable)}
              control={
                <Switch
                  label={t(`Avisar a ${name} de ${one.device.name}`, `Tell ${name} about ${one.device.name}`)}
                  // A no turns it off. Turning it on again asks again.
                  on={one.told && one.takes !== false}
                  onTurn={async (on) => {
                    await api.setTold(one.deviceId, userId, on).catch((e) => toast(explain(e)));
                    await onChanged();
                  }}
                />
              }
            />
          ))}
        </div>
      </Under>
    );

  return (
    <Under class="people" back={ACCESS} title={name}>
      {who.spaces.map(({ spaceId, grant, devices: on }) => (
        <div class="rows" key={spaceId}>
          <Row
            to={`${up}/general/${encodeURIComponent(spaceId)}`}
            title={GENERAL}
            // With more than one space there is a general permission for each, so it says which devices it is for.
            note={who.spaces.length > 1 ? devicesText(devices.filter((d) => d.spaceId === spaceId), devices) : ''}
            end={<May grants={grant ? [grant] : []} says={grant ? summary({ grant }) : t('Ninguno', 'None')} />}
          />
          {devices
            .filter((d) => d.spaceId === spaceId)
            .map((d) => {
              const now = on.find((one) => one.deviceId === d.id);
              return (
                <DeviceRow
                  key={d.id}
                  name={name}
                  device={d}
                  now={now}
                  follows={now?.own === false}
                  to={`${up}/${encodeURIComponent(d.id)}`}
                  {...((now || grant) && { onTurn: (turned: boolean) => turn(d.id, turned, !!now) })}
                />
              );
            })}
        </div>
      ))}
      {told.length > 0 && (
        <div class="rows apart">
          <Row to={`${up}/tell`} title={TELL} note={listText(told.filter((one) => one.told && one.takes !== false).map((one) => one.device.name))} />
        </div>
      )}
      <div class="actions">
        <button class="plain" onClick={() => setRemoving(true)}>
          {t('Quitar acceso', 'Remove access')}
        </button>
      </div>
      {removing && (
        <ConfirmSheet
          title={t(`Quitar a ${name}`, `Remove ${name}`)}
          text={t('Pierde el acceso a todos tus aparatos y se para lo que esté enviando.', 'They lose access to all your devices, and whatever they are sending stops.')}
          action={t('Quitar', 'Remove')}
          run={async () => {
            for (const { spaceId } of who.spaces)
              await api.removeMember(spaceId, userId).catch((e) => {
                // They are out already: they left, or an earlier try got this far.
                if (!(e instanceof ApiError && e.status === 404)) throw e;
              });
          }}
          onDone={() => {
            toast(t('Acceso quitado', 'Access removed'));
            if (here.current) goUp(ACCESS.to);
            void onChanged();
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </Under>
  );
}

const TELL = t('Avisar al ponérmelo', 'Tell them when I put it on');

type RowProps = {
  /** Who it is about. */
  name: string;
  device: Device;
  now: Allowed | undefined;
  /** It is the general permission. */
  follows?: boolean;
  /** Where it is changed, for whoever may. */
  to?: string;
  onTurn?: (on: boolean) => Promise<void>;
};
/** What somebody, or some program, may do on one device, and the switch that holds it back. */
export function DeviceRow({ name, device, now, follows = false, to, onTurn }: RowProps) {
  const over = !!now && isOver(now.grant);
  return (
    <Row
      title={device.name}
      note={deviceNote(now, device)}
      end={<May grants={now && !over ? [now.grant] : []} says={now ? heldText(now.grant, follows) : ''} />}
      off={!now || !!now.grant.paused || over}
      to={to}
      // One that ended is renewed on its own screen. A switch would say that it is on.
      control={!over && !!onTurn && <Switch label={t(`${name} puede usar ${device.name}`, `${name} can use ${device.name}`)} on={!!now && !now.grant.paused} onTurn={onTurn} />}
    />
  );
}

/** What the symbols and the switch of a device do not say. */
function deviceNote(now: Allowed | undefined, d: Device) {
  if (!now) return t('Sin permiso', 'No permission');
  if (isOver(now.grant)) return t('Caducado', 'Expired');
  return d.paused ? t('En pausa para todos', 'Paused for everyone') : '';
}

function answerText({ takes }: OnDevice, reachable: boolean) {
  if (takes === false) return t('Lo ha rechazado', 'They said no');
  if (takes === null) return t('Aún no ha respondido', 'No answer yet');
  return reachable ? '' : t('Tiene las notificaciones apagadas', 'Their notifications are off');
}
