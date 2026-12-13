import { useEffect, useState } from 'preact/hooks';
import { z } from 'zod';
import {
  CreateConnectionInputSchema,
  DeviceLinkInputSchema,
  type ApiClient,
  type Connection,
  type CreateConnectionInput,
  type Device,
} from '../api/client';
import type { ControlState } from '../control/session';
import { clockTime } from '../ui/format';
import { Icon } from '../ui/icons';
import { Sheet } from '../ui/sheet';

const KIND_LABEL: Record<Connection['kind'], string> = {
  pishock: 'PiShock',
  openshock: 'OpenShock',
};

export function Conexiones({
  api,
  device,
  live,
  onLink,
  toast,
}: {
  api: ApiClient;
  device: Device;
  live: ControlState;
  onLink: () => void;
  toast: (t: string) => void;
}) {
  const [list, setList] = useState<Connection[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState<Connection | null>(null);

  const reload = () => api.connections(device.spaceId).then(setList, () => setList([]));

  useEffect(() => {
    void reload();
  }, [api, device.spaceId]);

  const remove = async (c: Connection) => {
    try {
      await api.deleteConnection(device.spaceId, c.id);
      setList((prev) => prev?.filter((x) => x.id !== c.id) ?? null);
      toast(`${c.label} eliminada`);
    } catch {
      toast(`No se pudo eliminar ${c.label}`);
    }
  };

  return (
    <section class="side" aria-labelledby="conexiones-title">
      <div class="folio">{api.kind === 'demo' ? 'Modo demostración' : 'Tu espacio'}</div>
      <h1 id="conexiones-title">Conexiones</h1>
      <p class="intro">
        Cuentas PiShock y OpenShock vinculadas a este espacio. Las credenciales se cifran al guardar y nunca vuelven a mostrarse.
      </p>
      <div class="rows">
        <button class="row" onClick={onLink}>
          <span class="token">
            <Icon name="Control" />
          </span>
          <span class="text">
            <strong>Enlace en vivo</strong>
            <small>
              {live.link === 'up' ? 'Enlazado' : live.link === 'connecting' ? 'Conectando' : 'Sin enlace'} ·{' '}
              {live.ackAt ? `Última confirmación a las ${clockTime(live.ackAt)}` : 'Sin confirmaciones todavía'}
            </small>
          </span>
          <span class="arrow" aria-hidden="true">
            ↗
          </span>
        </button>
      </div>

      <div class="between section-head">
        <h2 class="section-title">Cuentas guardadas</h2>
        <button class="plain" onClick={() => setAdding(true)}>
          + Añadir conexión
        </button>
      </div>

      <div class="rows">
        {list === null && <p class="sub pad">Cargando…</p>}
        {list && list.length === 0 && (
          <p class="sub pad">No hay credenciales guardadas todavía en este espacio.</p>
        )}
        {list?.map((c) => (
          <div class="row" key={c.id}>
            <span class="token">
              <Icon name="Conexiones" />
            </span>
            <span class="text">
              <strong>{c.label}</strong>
              <small>
                {KIND_LABEL[c.kind]} · Credenciales guardadas (solo escritura)
                {c.deviceIds.includes(device.id) ? ' · Vinculada a este aparato' : ''}
              </small>
            </span>
            {c.kind === device.kind && !c.deviceIds.includes(device.id) && device.isOwner && (
              <button class="plain" onClick={() => setLinking(c)} aria-label={`Vincular ${device.name} a ${c.label}`}>
                Vincular
              </button>
            )}
            <button
              class="plain"
              onClick={() => remove(c)}
              aria-label={`Eliminar conexión ${c.label}`}
            >
              Eliminar
            </button>
          </div>
        ))}
      </div>

      {linking && (
        <LinkSheet
          api={api}
          device={device}
          connection={linking}
          onClose={() => setLinking(null)}
          onLinked={() => {
            const id = linking.id;
            setList((prev) =>
              prev?.map((x) => ({
                ...x,
                deviceIds:
                  x.id === id
                    ? [...x.deviceIds.filter((d) => d !== device.id), device.id]
                    : x.deviceIds.filter((d) => d !== device.id),
              })) ?? null,
            );
            setLinking(null);
            toast(`${device.name} vinculado a ${linking.label}`);
          }}
        />
      )}

      {adding && (
        <AddConnectionSheet
          api={api}
          spaceId={device.spaceId}
          onClose={() => setAdding(false)}
          onCreated={(created) => {
            setList((prev) => (prev ? [...prev, created] : [created]));
            setAdding(false);
            toast(`${created.label} guardada`);
          }}
        />
      )}
    </section>
  );
}

function AddConnectionSheet({
  api,
  spaceId,
  onClose,
  onCreated,
}: {
  api: ApiClient;
  spaceId: string;
  onClose: () => void;
  onCreated: (c: Connection) => void;
}) {
  const [kind, setKind] = useState<'pishock' | 'openshock'>('pishock');
  const [label, setLabel] = useState('');
  // PiShock write-only fields
  const [username, setUsername] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [shareCode, setShareCode] = useState('');
  // OpenShock write-only fields
  const [apiToken, setApiToken] = useState('');
  const [shockerId, setShockerId] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const clearSecrets = () => {
    setApiKey('');
    setShareCode('');
    setApiToken('');
  };

  const submit = async (e: Event) => {
    e.preventDefault();
    setError('');

    const payload: CreateConnectionInput =
      kind === 'pishock'
        ? {
            kind: 'pishock',
            label: label.trim(),
            config: {
              kind: 'pishock',
              username: username.trim(),
              apiKey: apiKey.trim(),
              shareCode: shareCode.trim(),
              ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
            },
          }
        : {
            kind: 'openshock',
            label: label.trim(),
            config: {
              kind: 'openshock',
              apiToken: apiToken.trim(),
              shockerId: shockerId.trim(),
              ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
            },
          };

    const checked = CreateConnectionInputSchema.safeParse(payload);
    if (!checked.success) {
      setError(
        kind === 'openshock'
          ? 'Revisa los campos: el Shocker ID debe ser un UUID válido y el token no puede estar vacío.'
          : 'Completa etiqueta, usuario, API key y share code de PiShock.',
      );
      return;
    }

    setSaving(true);
    try {
      const created = await api.createConnection(spaceId, payload);
      clearSecrets();
      onCreated(created);
    } catch {
      setError('No se pudo guardar la conexión.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet title="Nueva conexión" onClose={onClose}>
      <form onSubmit={submit} autoComplete="off">
        <p>
          Formulario de solo escritura: las claves se envían cifradas al servidor y nunca se vuelven a mostrar.
        </p>
        <label class="formrow">
          <span>Proveedor</span>
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.currentTarget.value as 'pishock' | 'openshock');
              setError('');
            }}
          >
            <option value="pishock">PiShock</option>
            <option value="openshock">OpenShock</option>
          </select>
        </label>
        <input
          class="wide"
          required
          maxLength={128}
          placeholder="Etiqueta (ej. PiShock casa)"
          aria-label="Etiqueta de la conexión"
          value={label}
          onInput={(e) => setLabel(e.currentTarget.value)}
        />
        {kind === 'pishock' ? (
          <>
            <input
              class="wide"
              required
              placeholder="Usuario de PiShock"
              aria-label="Usuario de PiShock"
              autoComplete="off"
              value={username}
              onInput={(e) => setUsername(e.currentTarget.value)}
            />
            <input
              class="wide"
              type="password"
              required
              placeholder="API Key de PiShock"
              aria-label="API Key de PiShock"
              autoComplete="new-password"
              value={apiKey}
              onInput={(e) => setApiKey(e.currentTarget.value)}
            />
            <input
              class="wide"
              type="password"
              required
              placeholder="Share code"
              aria-label="Share code de PiShock"
              autoComplete="new-password"
              value={shareCode}
              onInput={(e) => setShareCode(e.currentTarget.value)}
            />
          </>
        ) : (
          <>
            <input
              class="wide"
              type="password"
              required
              placeholder="API Token de OpenShock"
              aria-label="API Token de OpenShock"
              autoComplete="new-password"
              value={apiToken}
              onInput={(e) => setApiToken(e.currentTarget.value)}
            />
            <input
              class="wide"
              required
              placeholder="Shocker ID (UUID)"
              aria-label="Shocker ID de OpenShock"
              autoComplete="off"
              value={shockerId}
              onInput={(e) => setShockerId(e.currentTarget.value)}
            />
          </>
        )}
        <input
          class="wide"
          type="url"
          placeholder="URL del servidor (opcional)"
          aria-label="URL base opcional"
          value={baseUrl}
          onInput={(e) => setBaseUrl(e.currentTarget.value)}
        />
        {error && <p class="error">{error}</p>}
        <div class="actions">
          <button class="action" type="submit" disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar credenciales'}
          </button>
          <button class="plain" type="button" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function LinkSheet({
  api,
  device,
  connection,
  onClose,
  onLinked,
}: {
  api: ApiClient;
  device: Device;
  connection: Connection;
  onClose: () => void;
  onLinked: () => void;
}) {
  const [remoteId, setRemoteId] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const isPi = connection.kind === 'pishock';

  const submit = async (e: Event) => {
    e.preventDefault();
    setError('');
    const checked = DeviceLinkInputSchema.safeParse({ connectionId: connection.id, remoteId });
    if (!checked.success || (!isPi && !z.uuid().safeParse(checked.data.remoteId).success)) {
      setError(isPi ? 'Escribe el share code.' : 'El Shocker ID debe ser un UUID válido.');
      return;
    }
    setSaving(true);
    try {
      await api.linkDevice(device.id, checked.data);
      onLinked();
    } catch {
      setError('No se pudo vincular. Comprueba que la conexión es del mismo proveedor.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet title={`Vincular ${device.name}`} onClose={onClose}>
      <form onSubmit={submit} autoComplete="off">
        <p>
          Desde ahora las órdenes de {device.name} llegarán al aparato real de {connection.label}. Sin vínculo se
          quedan en el simulador.
        </p>
        <input
          class="wide"
          required
          placeholder={isPi ? 'Share code de PiShock' : 'Shocker ID (UUID)'}
          aria-label={isPi ? 'Share code' : 'Shocker ID'}
          value={remoteId}
          onInput={(e) => setRemoteId(e.currentTarget.value)}
        />
        {error && <p class="error">{error}</p>}
        <div class="actions">
          <button class="action" type="submit" disabled={saving}>
            {saving ? 'Vinculando…' : 'Vincular'}
          </button>
          <button class="plain" type="button" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </form>
    </Sheet>
  );
}
