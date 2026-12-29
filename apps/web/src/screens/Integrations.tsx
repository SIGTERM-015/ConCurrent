// What uses the devices and is not a person: API keys, programs authorised with OAuth, webhooks and buttons. A section of Access that folds.
import { docsOf, type DeviceKeyView, type Grant, type IntegrationView } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { explain } from '../api/errors';
import { useRead } from '../api/kept';
import { NO_NAME, theirs } from '../ui/format';
import { Icon } from '../ui/icons';
import { t } from '../ui/language';
import { May } from '../ui/modes';
import { Loading, NotLoaded } from '../ui/notice';
import { Row } from '../ui/row';
import { hrefTo } from '../ui/screen';
import { useShell } from '../ui/shell';
import { isNightly } from '../ui/sky';
import { Switch } from '../ui/switch';
import { storedText } from '../ui/stored';
import { Buttons } from './Buttons';
import { LinkRows, type Sent } from './Link';
import { heldText, mayUse } from './Permissions';
import { mayNow, nameOf, nowText, whereText, type Who } from './Person';

/** A program that somebody authorised, once, with what it may do on each device. */
export type Program = Omit<IntegrationView, 'grant'> & { on: Array<{ deviceId: string; grant: Grant }> };
type Read = { programs: Program[]; buttons: DeviceKeyView[] };

/** The programs and the buttons of these devices: everybody's on the ones of this person, and their own on the rest. */
export function usePrograms(api: ApiClient, devices: readonly Device[]) {
  const reading = useRead<Read>(api, 'programs', async () => {
    const all = await Promise.all(
      devices.map(async ({ id }) => {
        const [integrations, keys] = await Promise.all([api.integrations(id), api.keys(id)]);
        return { id, integrations, keys };
      }),
    );
    const programs = new Map<string, Program>();
    for (const { id: deviceId, integrations } of all)
      for (const { grant, ...one } of integrations) programs.set(one.id, { ...one, on: [...(programs.get(one.id)?.on ?? []), { deviceId, grant }] });
    // The widgets, the notification and the USB of a phone are of that phone, which has where to turn each one off.
    return { programs: [...programs.values()], buttons: all.flatMap(({ keys }) => keys.filter((key) => !key.widget && !key.notice && !key.cable)) };
  });
  useEffect(() => void reading.load(), [api, devices]);
  return reading;
}
/** With the name of its owner on those of others. */
export const named = (devices: readonly Device[]) => devices.map((d) => (d.owner || !d.ownerName ? d : { ...d, name: theirs(d.name, d.ownerName) }));

const unfolded = storedText('concurrent-integrations');

type Props = {
  api: ApiClient;
  /** All the devices of this person, and those of others that they may use. */
  devices: readonly Device[];
  /** The API keys, the webhooks and the names of people, for an owner. `current` is whether they were read in this visit. Null until they are read. */
  owner?: { keys: Sent[]; people: Who[]; current: boolean } | null;
  /** They asked for this section, so it starts open. */
  asked: boolean;
  /** Reads what is in `owner` again. */
  onChanged?: () => Promise<void>;
};

export function Integrations({ api, devices: all, owner, asked, onChanged }: Props) {
  const { toast } = useShell();
  const { read, current, error, load } = usePrograms(api, all);
  const [turned, setTurned] = useState<boolean | null>(asked || null);
  const fold = (open: boolean) => (setTurned(open), unfolded.write(open ? '1' : '0'));
  useEffect(() => void (asked && fold(true)), [asked]);
  const devices = named(all);
  const own = devices.filter((d) => d.owner);
  const keys = owner?.keys ?? [];
  const hooks = (owner?.people ?? []).flatMap((who) => {
    const on = who.kind === 'webhook' && who.spaces.flatMap((space) => space.devices)[0];
    const device = on && own.find((d) => d.id === on.deviceId);
    return device ? [{ who, device, grant: on.grant }] : [];
  });
  const known = !error && read && owner !== null;
  const many = known ? keys.length + read.programs.length + hooks.length + read.buttons.length : null;
  const open = turned ?? (unfolded.read() === '1' && (error !== '' || !!many));
  // What was open stays so, also when the last thing in it goes. Unless somebody folded it before this ran.
  useEffect(() => void (open && setTurned((was) => was ?? true)), [open]);
  // Whoever has no device cannot make anything here.
  if (!own.length && !error && !many) return null;

  const reload = async () => void (await Promise.all([load(), onChanged?.()]));
  const turn = async ({ userId }: Who, device: Device, on: boolean) => {
    await api.changeGrant(device.id, userId, { paused: !on }).catch((e) => toast(explain(e)));
    await onChanged?.();
  };
  const programs = read?.programs.filter((one) => !one.mcp) ?? [];
  const assistants = read?.programs.filter((one) => one.mcp) ?? [];
  return (
    <>
      <h2 class="section-title">
        <button class="fold" aria-expanded={open} aria-controls="integrations" onClick={() => fold(!open)}>
          <span>{t('Integraciones', 'Integrations')}</span>
          {!open && many !== null && <span class="many">{many}</span>}
          <Icon name="chevron" class="small" />
        </button>
      </h2>
      <div id="integrations" hidden={!open}>
        {own.length > 0 && (
          <div class="actions">
            <a class="plain" href={hrefTo('access', 'key')}>
              {t('Crear clave', 'Create key')}
            </a>
          </div>
        )}
        {error ? (
          <NotLoaded why={error} retry={reload} />
        ) : known ? (
          <div inert={!current || owner?.current === false}>
            <Group title={t('Claves de API', 'API keys')} some={keys.length}>
              <LinkRows api={api} links={keys} devices={own} onChanged={reload} />
            </Group>
            <Group title="OAuth" some={programs.length}>
              <ProgramRows programs={programs} devices={devices} />
            </Group>
            <Group title="MCP" some={assistants.length}>
              <ProgramRows programs={assistants} devices={devices} />
            </Group>
            <Group title="Webhooks" some={hooks.length}>
              <div class="rows">
                {hooks.map(({ who, device, grant }) => (
                  <Row
                    key={who.userId}
                    title={nameOf(who)}
                    note={devices.length > 1 && device.name}
                    end={<May grants={[grant]} says={heldText(grant)} />}
                    off={!!grant.paused}
                    to={hrefTo('access', 'person', who.userId)}
                    control={<Switch label={mayUse(nameOf(who))} on={!grant.paused} onTurn={(on) => turn(who, device, on)} />}
                  />
                ))}
              </div>
            </Group>
            <Group title={t('Botones', 'Buttons')} some={read.buttons.length}>
              <Buttons api={api} devices={devices} keys={read.buttons} people={owner?.people ?? []} onChanged={load} />
            </Group>
          </div>
        ) : (
          <Loading />
        )}
        {own.length > 0 && (
          <p class="sub pad">
            <a href="/openapi.json" target="_blank">
              OpenAPI
            </a>{' '}
            ·{' '}
            <a href={docsOf(isNightly() ? 'nightly' : 'stable') + 'developers/api/'} target="_blank" rel="noreferrer">
              {t('Documentación', 'Docs')}
            </a>
          </p>
        )}
      </div>
    </>
  );
}

function Group({ title, some, children }: { title: string; some: number; children: ComponentChildren }) {
  if (!some) return null;
  return (
    <>
      <h3 class="group">{title}</h3>
      {children}
    </>
  );
}

function ProgramRows({ programs, devices }: { programs: readonly Program[]; devices: readonly Device[] }) {
  return (
    <div class="rows">
      {programs.map((one) => {
        const now = mayNow(one.on, devices);
        const note = [!one.mine && t(`De ${one.userName ?? NO_NAME}`, one.userName ?? NO_NAME), whereText(one.on, devices)].filter(Boolean).join(' · ');
        return <Row key={one.id} title={one.name} note={note} end={<May grants={now} says={nowText(now)} />} off={!now.length} to={hrefTo('access', 'program', one.id)} />;
      })}
    </div>
  );
}
