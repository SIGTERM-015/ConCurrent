import { useEffect, useState } from 'preact/hooks';
import type { ApiClient, Connection } from '../api/client';
import type { ControlState } from '../control/session';
import { clockTime } from '../ui/format';
import { Icon, type IconName } from '../ui/icons';

const ICON: Record<Connection['kind'], IconName> = { pishock: 'Conexiones', openshock: 'Conexiones', webhook: 'signal', band: 'band' };

export function Conexiones({ api, live, onLink, toast }: { api: ApiClient; live: ControlState; onLink: () => void; toast: (t: string) => void }) {
  const [list, setList] = useState<Connection[] | null>(null);
  useEffect(() => {
    api.connections().then(setList, () => setList([]));
  }, [api]);

  const toggle = async (c: Connection) => {
    try {
      const next = await api.setLinked(c.id, !c.linked);
      setList((l) => l?.map((x) => (x.id === next.id ? next : x)) ?? null);
      toast(next.linked ? `${next.name} vinculado` : `${next.name} desvinculado`);
    } catch {
      toast(`No se pudo cambiar ${c.name}`);
    }
  };

  return (
    <section class="side" aria-labelledby="conexiones-title">
      <div class="folio">{api.kind === 'demo' ? 'Modo demostración' : 'Tu espacio'}</div>
      <h1 id="conexiones-title">Conexiones</h1>
      <p class="intro">Dispositivos, enlaces y entradas que mueven la huella.</p>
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
        {list?.map((c) => (
          <div class="row" key={c.id}>
            <span class="token">
              <Icon name={ICON[c.kind]} />
            </span>
            <span class="text">
              <strong>{c.name}</strong>
              <small>{c.detail}</small>
            </span>
            <button class="plain" onClick={() => toggle(c)} aria-label={`${c.linked ? 'Desvincular' : 'Vincular'} ${c.name}`}>
              {c.linked ? 'Desvincular' : 'Vincular'}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
