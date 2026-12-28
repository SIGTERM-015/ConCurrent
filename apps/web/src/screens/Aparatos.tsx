import type { ConnectionView } from '@concurrent/core';
import { useEffect, useState } from 'preact/hooks';
import { cableKey, type ApiClient, type Device } from '../api/client';
import { explain } from '../api/errors';
import { useKept } from '../api/kept';
import { listText, providerName } from '../ui/format';
import { Icon } from '../ui/icons';
import { t } from '../ui/language';
import { ConfirmSheet, Sheet } from '../ui/sheet';
import { useShell } from '../ui/shell';

type Removal = { kind: 'device' | 'link'; device: Device } | { kind: 'account'; spaceId: string; account: ConnectionView };
type Account = { spaceId: string; account: ConnectionView };

type Props = {
  api: ApiClient;
  /** The ones this person owns. */
  devices: Device[];
  onAdd: () => void;
  onInvited: () => void;
  onLink: (device: Device) => void;
  onChange: () => Promise<void>;
};

export function Aparatos({ api, devices, onAdd, onInvited, onLink, onChange }: Props) {
  const { toast } = useShell();
  const [accounts, setAccounts] = useKept<Account[]>(api, 'accounts');
  /** For each device on a cable, the phone that has it. */
  const [phones, setPhones] = useKept<Record<string, string | undefined>>(api, 'phones');
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Device | null>(null);
  const [removing, setRemoving] = useState<Removal | null>(null);

  const load = async () => {
    setError('');
    try {
      const { actor, spaces } = await api.me();
      const mine = spaces.filter((s) => s.ownerId === actor.id);
      const lists = await Promise.all(
        mine.map(async ({ id: spaceId }) => (await api.connections(spaceId)).map((account) => ({ spaceId, account }))),
      );
      setAccounts(lists.flat());
    } catch (e) {
      setError(explain(e));
    }
  };
  useEffect(() => void load(), [api]);
  const onCable = devices.filter((d) => d.cable).map((d) => d.id);
  useEffect(() => {
    void Promise.all(onCable.map(async (id) => [id, (await cableKey(api, id))?.name])).then((all) => setPhones(Object.fromEntries(all)), (e) => toast(explain(e)));
  }, [api, onCable.join()]);
  const unplug = async ({ id }: Device) => {
    setOpen(null);
    try {
      const key = await cableKey(api, id);
      if (key) await api.revokeKey(id, key.id);
      toast(t('Hecho', 'Done'));
    } catch (e) {
      toast(explain(e));
    }
    await onChange();
  };

  const accountOf = (device: Device) => accounts?.find((a) => a.account.deviceIds.includes(device.id))?.account.label;
  const namesOn = (account: ConnectionView) => devices.filter((d) => account.deviceIds.includes(d.id)).map((d) => d.name);

  const cableText = (d: Device) => ['Cable', phones?.[d.id], d.online === false && t('Móvil sin conexión', 'Phone offline')].filter(Boolean).join(' · ');
  const status = (d: Device) =>
    d.cable ? cableText(d) : d.linked ? `${accountOf(d) ?? providerName[d.kind]}${d.online === false ? t(' · Apagado o sin red', ' · Off or without network') : ''}` : t('Simulador, sin conectar', 'Simulator, not connected');
  const remove = (removal: Removal) => {
    setOpen(null);
    setRemoving(removal);
  };

  return (
    <section class="side" aria-labelledby="aparatos-title">
      <h1 id="aparatos-title">{t('Aparatos', 'Devices')}</h1>
      <div class="rows">
        {devices.length === 0 && <p class="sub pad">{t('No tienes ninguno propio.', 'You have none of your own.')}</p>}
        {devices.map((d) => (
          <button class="row" key={d.id} onClick={() => setOpen(d)}>
            <span class="token">
              <Icon name="Aparatos" />
            </span>
            <span class="text">
              <strong>{d.name}</strong>
              <small>{status(d)}</small>
            </span>
            <span class="arrow" aria-hidden="true">
              ↗
            </span>
          </button>
        ))}
      </div>
      <div class="actions">
        <button class="action" onClick={onAdd}>
          {t('Añadir un aparato', 'Add a device')}
        </button>
        <button class="plain" onClick={onInvited}>
          {t('Usar una invitación', 'Use an invitation')}
        </button>
      </div>

      {error ? (
        <div class="problem" role="alert">
          <p>{t('Tus cuentas no han cargado.', 'Your accounts did not load.')} {error}</p>
          <div class="actions">
            <button class="action" onClick={load}>
              {t('Reintentar', 'Try again')}
            </button>
          </div>
        </div>
      ) : (
        accounts !== null &&
        accounts.length > 0 && (
          <>
            <h2 class="section-title">{t('Cuentas conectadas', 'Connected accounts')}</h2>
            <p class="sub">{t('De PiShock y OpenShock. Las claves se guardan cifradas.', 'From PiShock and OpenShock. Keys are stored encrypted.')}</p>
            <div class="rows">
              {accounts.map(({ spaceId, account }) => (
                <div class="row" key={account.id}>
                  <span class="text">
                    <strong>{account.label}</strong>
                    <small>{namesOn(account).length ? `${t('Para', 'For')} ${listText(namesOn(account))}` : t('Sin aparatos', 'No devices')}</small>
                  </span>
                  <button class="plain" onClick={() => remove({ kind: 'account', spaceId, account })} aria-label={t(`Quitar la cuenta ${account.label}`, `Remove the account ${account.label}`)}>
                    {t('Quitar', 'Remove')}
                  </button>
                </div>
              ))}
            </div>
          </>
        )
      )}

      {open && (
        <Sheet title={open.name} onClose={() => setOpen(null)}>
          <p>{status(open)}</p>
          <div class="rows">
            {open.cable ? (
              <button class="row" onClick={() => void unplug(open)}>
                <strong class="text">{t('Desactivar el modo cable', 'Turn cable mode off')}</strong>
              </button>
            ) : (
              <button class="row" onClick={() => onLink(open)}>
                <span class="text">
                  <strong>{open.linked ? t('Cambiar de aparato', 'Switch device') : t('Conectar', 'Connect')}</strong>
                  <small>{open.linked ? t('Los permisos que has dado no cambian.', 'The permissions you gave stay the same.') : t('Con tu cuenta de PiShock u OpenShock.', 'With your PiShock or OpenShock account.')}</small>
                </span>
              </button>
            )}
            {open.linked && !open.cable && (
              <button class="row" onClick={() => remove({ kind: 'link', device: open })}>
                <span class="text">
                  <strong>{t('Desconectar', 'Disconnect')}</strong>
                  <small>{t('Conserva los permisos y pasa al simulador.', 'Keeps the permissions and goes to the simulator.')}</small>
                </span>
              </button>
            )}
            <button class="row" onClick={() => remove({ kind: 'device', device: open })}>
              <span class="text">
                <strong class="error">{t('Eliminar', 'Delete')}</strong>
                <small>{t('También para quien hayas invitado.', 'Also for everyone you invited.')}</small>
              </span>
            </button>
          </div>
        </Sheet>
      )}

      {removing && (
        <ConfirmSheet
          {...describe(removing, removing.kind === 'account' ? namesOn(removing.account) : [])}
          run={(force) =>
            removing.kind === 'account'
              ? api.deleteConnection(removing.spaceId, removing.account.id, force)
              : removing.kind === 'device'
                ? api.deleteDevice(removing.device.id, force)
                : api.unlinkDevice(removing.device.id, force).then(() => {})
          }
          onDone={() => {
            setRemoving(null);
            toast(t('Hecho', 'Done'));
            void Promise.all([load(), onChange()]);
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </section>
  );
}

function describe(removal: Removal, affected: string[]) {
  if (removal.kind === 'account')
    return {
      title: t('Quitar la cuenta', 'Remove the account'),
      text: affected.length
        ? t(`Se desconecta ${listText(affected)}.`, `It disconnects ${listText(affected)}.`)
        : t(`Se borran los datos de ${removal.account.label}.`, `The details of ${removal.account.label} are deleted.`),
      action: t('Quitar', 'Remove'),
    };
  if (removal.kind === 'device')
    return {
      title: t(`Eliminar ${removal.device.name}`, `Delete ${removal.device.name}`),
      text: t('Se para y se borra. Quien hayas invitado pierde el acceso.', 'It stops and is deleted. Everyone you invited loses access.'),
      action: t('Eliminar', 'Delete'),
    };
  return {
    title: t(`Desconectar ${removal.device.name}`, `Disconnect ${removal.device.name}`),
    text: t('Se para y pasa al simulador hasta que lo conectes otra vez.', 'It stops and goes to the simulator until you connect it again.'),
    action: t('Desconectar', 'Disconnect'),
  };
}
