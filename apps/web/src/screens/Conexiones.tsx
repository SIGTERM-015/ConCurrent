import type { ConnectionView } from '@concurrent/core';
import { useEffect, useState } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { explain } from '../api/errors';
import type { ControlState } from '../control/session';
import { clockTime, providerName } from '../ui/format';
import { Icon } from '../ui/icons';
import { ConfirmSheet } from '../ui/sheet';
import { useShell } from '../ui/shell';

type Removal = { kind: 'device' | 'link'; device: Device } | { kind: 'account'; spaceId: string; account: ConnectionView };
type Account = { spaceId: string; account: ConnectionView };

export function Conexiones({
  api,
  devices,
  live,
  onLiveLink,
  onAdd,
  onInvited,
  onLink,
  onChange,
}: {
  api: ApiClient;
  /** The ones this person owns. */
  devices: Device[];
  live: ControlState;
  onLiveLink: () => void;
  onAdd: () => void;
  onInvited: () => void;
  onLink: (device: Device) => void;
  onChange: () => Promise<void>;
}) {
  const { toast } = useShell();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState('');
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

  return (
    <section class="side" aria-labelledby="conexiones-title">
      <div class="folio">Lo tuyo</div>
      <h1 id="conexiones-title">Conexiones</h1>
      <div class="rows">
        <button class="row" onClick={onLiveLink}>
          <span class="token">
            <Icon name="Control" />
          </span>
          <span class="text">
            <strong>Enlace en vivo</strong>
            <small>
              {live.link === 'up' ? (live.simulated ? 'Con el simulador' : 'Enlazado') : live.link === 'connecting' ? 'Conectando' : 'Sin enlace'} ·{' '}
              {live.ackAt === null ? 'Sin confirmaciones todavía' : `Última confirmación a las ${clockTime(live.ackAt)}`}
            </small>
          </span>
          <span class="arrow" aria-hidden="true">
            ↗
          </span>
        </button>
      </div>

      <div class="between section-head">
        <h2 class="section-title">Tus aparatos</h2>
        <button class="plain" onClick={onAdd}>
          + Añadir
        </button>
      </div>
      <div class="rows">
        {devices.length === 0 && <p class="sub pad">Todavía no tienes ninguno propio.</p>}
        {devices.map((d) => (
          <div class="row" key={d.id}>
            <span class="token">
              <Icon name="band" />
            </span>
            <span class="text">
              <strong>{d.name}</strong>
              <small>
                {d.linked
                  ? `${accountOf(d) ?? providerName[d.kind]}${d.online === false ? ' · Apagado o sin red' : ''}`
                  : 'Simulador · No llega a ningún aparato'}
              </small>
            </span>
            <span class="row-actions">
              <button class="plain" onClick={() => onLink(d)} aria-label={`${d.linked ? 'Cambiar el vínculo de' : 'Vincular'} ${d.name}`}>
                {d.linked ? 'Cambiar' : 'Vincular'}
              </button>
              {d.linked && (
                <button class="plain" onClick={() => setRemoving({ kind: 'link', device: d })} aria-label={`Desvincular ${d.name}`}>
                  Desvincular
                </button>
              )}
              <button class="plain" onClick={() => setRemoving({ kind: 'device', device: d })} aria-label={`Eliminar ${d.name}`}>
                Eliminar
              </button>
            </span>
          </div>
        ))}
      </div>

      <div class="between section-head">
        <h2 class="section-title">De otra persona</h2>
        <button class="plain" onClick={onInvited}>
          Tengo una invitación
        </button>
      </div>

      <h2 class="section-title">Cuentas guardadas</h2>
      <div class="rows">
        {error ? (
          <div class="problem" role="alert">
            <p>No he podido cargar la lista. {error}</p>
            <div class="actions">
              <button class="action" onClick={load}>
                Reintentar
              </button>
            </div>
          </div>
        ) : !accounts ? (
          <p class="sub pad">Cargando…</p>
        ) : accounts.length === 0 ? (
          <p class="sub pad">Ninguna todavía. Se guardan al vincular un aparato.</p>
        ) : (
          accounts.map(({ spaceId, account }) => (
            <div class="row" key={account.id}>
              <span class="token">
                <Icon name="Conexiones" />
              </span>
              <span class="text">
                <strong>{account.label}</strong>
                <small>{namesOn(account).join(', ') || 'Sin aparatos'} · Cifrada</small>
              </span>
              <span class="row-actions">
                <button class="plain" onClick={() => setRemoving({ kind: 'account', spaceId, account })} aria-label={`Eliminar la cuenta ${account.label}`}>
                  Eliminar
                </button>
              </span>
            </div>
          ))
        )}
      </div>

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
      title: 'Eliminar la cuenta',
      text: affected.length
        ? `${affected.join(' y ')} dejará de llegar al aparato y pasará al simulador.`
        : `Se borran los datos de ${removal.account.label}.`,
      action: 'Eliminar',
    };
  if (removal.kind === 'device')
    return {
      title: `Eliminar ${removal.device.name}`,
      text: 'Se borra de aquí, y nadie de los que invitaste podrá usarlo. Antes lo paro.',
      action: 'Eliminar',
    };
  return {
    title: `Desvincular ${removal.device.name}`,
    text: 'Lo paro y pasa al simulador. No llegará nada al aparato hasta que lo vincules otra vez.',
    action: 'Desvincular',
  };
}
