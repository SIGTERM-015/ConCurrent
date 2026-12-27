import type { ConnectionView } from '@concurrent/core';
import { useEffect, useState } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { explain } from '../api/errors';
import { providerName } from '../ui/format';
import { Icon } from '../ui/icons';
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
  const [accounts, setAccounts] = useState<Account[] | null>(null);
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

  const accountOf = (device: Device) => accounts?.find((a) => a.account.deviceIds.includes(device.id))?.account.label;
  const namesOn = (account: ConnectionView) => devices.filter((d) => account.deviceIds.includes(d.id)).map((d) => d.name);

  const status = (d: Device) =>
    d.linked ? `${accountOf(d) ?? providerName[d.kind]}${d.online === false ? ' · Apagado o sin red' : ''}` : 'Simulador · No llega a ningún aparato';
  const remove = (removal: Removal) => {
    setOpen(null);
    setRemoving(removal);
  };

  return (
    <section class="side" aria-labelledby="aparatos-title">
      <h1 id="aparatos-title">Aparatos</h1>
      <div class="rows">
        {devices.length === 0 && <p class="sub pad">Todavía no tienes ninguno propio.</p>}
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
          Añadir un aparato
        </button>
        <button class="plain" onClick={onInvited}>
          Usar el de otra persona
        </button>
      </div>

      {error ? (
        <div class="problem" role="alert">
          <p>No he podido cargar tus cuentas. {error}</p>
          <div class="actions">
            <button class="action" onClick={load}>
              Reintentar
            </button>
          </div>
        </div>
      ) : (
        accounts !== null &&
        accounts.length > 0 && (
          <>
            <h2 class="section-title">Tus cuentas</h2>
            <p class="sub">Con ellas llego a tus aparatos. Las claves se guardan cifradas.</p>
            <div class="rows">
              {accounts.map(({ spaceId, account }) => (
                <div class="row" key={account.id}>
                  <span class="text">
                    <strong>{account.label}</strong>
                    <small>{namesOn(account).length ? `La usa ${namesOn(account).join(' y ')}` : 'No la usa ningún aparato'}</small>
                  </span>
                  <button class="plain" onClick={() => remove({ kind: 'account', spaceId, account })} aria-label={`Quitar la cuenta ${account.label}`}>
                    Quitar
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
            <button class="row" onClick={() => onLink(open)}>
              <span class="text">
                <strong>{open.linked ? 'Conectar a otro aparato' : 'Conectar a tu aparato'}</strong>
                <small>{open.linked ? 'Por si lo has cambiado. Tu gente sigue igual.' : 'Con tu cuenta de PiShock u OpenShock.'}</small>
              </span>
            </button>
            {open.linked && (
              <button class="row" onClick={() => remove({ kind: 'link', device: open })}>
                <span class="text">
                  <strong>Desconectar</strong>
                  <small>Se queda aquí con tu gente, pero no le llega nada.</small>
                </span>
              </button>
            )}
            <button class="row" onClick={() => remove({ kind: 'device', device: open })}>
              <span class="text">
                <strong class="error">Eliminar</strong>
                <small>Desaparece, también para quien invitaste.</small>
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
            toast('Hecho');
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
      title: 'Quitar la cuenta',
      text: affected.length
        ? `${affected.join(' y ')} dejará de llegar al aparato y pasará al simulador.`
        : `Se borran los datos de ${removal.account.label}.`,
      action: 'Quitar',
    };
  if (removal.kind === 'device')
    return {
      title: `Eliminar ${removal.device.name}`,
      text: 'Se borra de aquí, y nadie de los que invitaste podrá usarlo. Antes lo paro.',
      action: 'Eliminar',
    };
  return {
    title: `Desconectar ${removal.device.name}`,
    text: 'Lo paro y pasa al simulador. No llegará nada al aparato hasta que lo conectes otra vez.',
    action: 'Desconectar',
  };
}
