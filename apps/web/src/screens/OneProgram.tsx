// A program that somebody authorised with OAuth: what it may do on each device, and the way to take it back.
import { useEffect, useState } from 'preact/hooks';
import { ApiError, type ApiClient, type Device } from '../api/client';
import { explain } from '../api/errors';
import { NO_NAME } from '../ui/format';
import { t } from '../ui/language';
import { goUp, useHere } from '../ui/leave';
import { NotLoaded } from '../ui/notice';
import { ACCESS, hrefTo, Under } from '../ui/screen';
import { ConfirmSheet } from '../ui/sheet';
import { useShell } from '../ui/shell';
import { ruleOf } from '../ui/warn';
import { named, usePrograms, type Program } from './Integrations';
import { Editor, SAVED, type Level } from './Permissions';
import { DeviceRow } from './Person';


type Props = {
  api: ApiClient;
  /** All the devices of this person, and those of others that they may use. */
  devices: readonly Device[];
  /** The program, and the device whose permission is open. */
  at: readonly string[];
};

export function OneProgram({ api, devices: all, at: [id, deviceId] }: Props) {
  const { toast } = useShell();
  const { read, current, error, fresh, load } = usePrograms(api, all);
  const [removing, setRemoving] = useState(false);
  const here = useHere();
  const find = (programs: readonly Program[] | undefined) => programs?.find((one) => one.id === id);
  const program = find(read?.programs);
  const gone = current && !program;
  // It was taken back, here or on another screen.
  useEffect(() => void (gone && !removing && goUp(ACCESS.to)), [gone]);
  if (!program || (error && !deviceId))
    return (
      <Under class="people" back={ACCESS} title={program?.name ?? (error ? t('Integraciones', 'Integrations') : t('Cargando', 'Loading'))}>
        {error && <NotLoaded why={error} retry={load} />}
      </Under>
    );

  const devices = named(all);
  const { name, returnsTo, modes, mine, userName, on } = program;
  const up = hrefTo('access', 'program', program.id);
  const device = devices.find((d) => d.owner && d.id === deviceId);
  if (device && on.some((one) => one.deviceId === device.id)) {
    const levelOf = ({ on }: Program): Level => ({
      now: on.find((one) => one.deviceId === device.id)?.grant ?? null,
      save: async (grant) => {
        await api.updateIntegration(device.id, program.id, grant);
        toast(SAVED);
        await load();
      },
    });
    return (
      <Editor
        key={device.id}
        back={{ to: up, label: name }}
        title={device.name}
        level={levelOf(program)}
        fresh={async () => {
          const now = find((await fresh()).programs);
          if (!now?.on.some((one) => one.deviceId === device.id)) throw new ApiError(404, 'integration_not_found');
          return levelOf(now);
        }}
        asked={modes}
        everyone={ruleOf([device])}
      />
    );
  }

  const turn = async (d: Device, on: boolean) => {
    await api.pauseIntegration(d.id, program.id, !on).catch((e) => toast(explain(e)));
    await load();
  };
  const remove = async () => {
    // The first one ends it on more than its device: everywhere for whoever authorised it, and in the whole space for an owner.
    for (const { deviceId } of on)
      await api.revokeIntegration(deviceId, program.id).catch((e) => {
        if (!(e instanceof ApiError && e.code === 'integration_not_found')) throw e;
      });
  };
  return (
    <Under class="people" back={ACCESS} title={name}>
      <p class="says">{[returnsTo ?? t('Un programa en un equipo', 'A program on a computer'), !mine && t(`La autorizó ${userName ?? NO_NAME}`, `Authorised by ${userName ?? NO_NAME}`)].filter(Boolean).join(' · ')}</p>
      <div class="rows" inert={!current}>
        {devices.map((d) => {
          const now = on.find((one) => one.deviceId === d.id);
          return now && <DeviceRow key={d.id} name={name} device={d} now={now} {...(d.owner && { to: `${up}/${encodeURIComponent(d.id)}`, onTurn: (on: boolean) => turn(d, on) })} />;
        })}
      </div>
      <div class="actions">
        <button class="plain" onClick={() => setRemoving(true)}>
          {t('Quitar acceso', 'Remove access')}
        </button>
      </div>
      {removing && (
        <ConfirmSheet
          title={t(`Quitar ${name}`, `Remove ${name}`)}
          text={
            mine
              ? t('Pierde el acceso a todos los aparatos en los que la autorizaste y se para lo que esté enviando.', 'It loses access to every device you authorised it on, and whatever it is sending stops.')
              : t('Pierde el acceso a todos tus aparatos y se para lo que esté enviando.', 'It loses access to all your devices, and whatever it is sending stops.')
          }
          action={t('Quitar', 'Remove')}
          run={remove}
          onDone={() => {
            toast(t('Acceso quitado', 'Access removed'));
            if (here.current) goUp(ACCESS.to);
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </Under>
  );
}
