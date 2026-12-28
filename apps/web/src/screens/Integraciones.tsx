import { GrantSchema, type Grant, type IntegrationView } from '@concurrent/core';
import { useEffect, useState } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { explain } from '../api/errors';
import { Icon } from '../ui/icons';
import { t } from '../ui/language';
import { ConfirmSheet, Sheet } from '../ui/sheet';
import { useShell } from '../ui/shell';
import { BAD_SCHEDULE, Expiry, GrantFields, mayUse, SAVED, summary, Switch, useSaving } from './Acceso';

const whose = ({ mine, userName }: IntegrationView) => (mine ? '' : t(`De ${userName ?? 'alguien sin nombre'} · `, `${userName ?? 'Someone without a name'} · `));

/** The programs that people authorised on this device. The owner sees all of them, anyone else their own. */
export function Integraciones({ api, device }: { api: ApiClient; device: Device }) {
  const { toast } = useShell();
  const [list, setList] = useState<IntegrationView[]>([]);
  const [open, setOpen] = useState<IntegrationView | null>(null);
  const load = () => api.integrations(device.id).then(setList, (error) => toast(explain(error)));
  useEffect(() => void load(), [device]);
  const saved = (text: string) => {
    toast(text);
    setOpen(null);
    void load();
  };
  const turn = async (one: IntegrationView, on: boolean) => {
    await api.updateIntegration(device.id, one.id, { ...one.grant, paused: on ? undefined : true }).catch((error) => toast(explain(error)));
    await load();
  };
  if (!list.length) return null;
  return (
    <>
      <h2 class="section-title">{t('Integraciones', 'Integrations')}</h2>
      <div class="rows">
        {list.map((one) => (
          <div class={'row' + (one.grant.paused ? ' off' : '')} key={one.id}>
            <button class="opens" onClick={() => setOpen(one)}>
              <span class="token">
                <Icon name="clave" />
              </span>
              <span class="text">
                <strong>{one.name}</strong>
                <small>
                  {whose(one)}
                  {summary(one)}
                </small>
              </span>
            </button>
            {device.owner && <Switch label={mayUse(one.name)} on={!one.grant.paused} onTurn={(on) => turn(one, on)} />}
          </div>
        ))}
      </div>
      {open && <IntegrationSheet key={open.id} api={api} device={device} integration={open} onClose={() => setOpen(null)} onSaved={saved} />}
    </>
  );
}

type SheetProps = { api: ApiClient; device: Device; integration: IntegrationView; onClose: () => void; onSaved: (text: string) => void };
function IntegrationSheet({ api, device, integration, onClose, onSaved }: SheetProps) {
  const { id, name, returnsTo, modes, mine, userName } = integration;
  const [grant, setGrant] = useState<Grant>(integration.grant);
  const [revoking, setRevoking] = useState(false);
  const { busy, error, setError, run } = useSaving();
  const who = userName ?? t('alguien sin nombre', 'someone without a name');
  const save = () => {
    const checked = GrantSchema.safeParse(grant);
    if (!checked.success) return setError(BAD_SCHEDULE);
    void run(async () => {
      await api.updateIntegration(device.id, id, checked.data);
      onSaved(SAVED);
    });
  };
  if (revoking)
    return (
      <ConfirmSheet
        title={t(`Quitar ${name}`, `Remove ${name}`)}
        text={
          mine
            ? t('Pierde el acceso a todos los aparatos en los que la autorizaste y se para lo que esté enviando.', 'It loses access to every device you authorised it on, and whatever it is sending stops.')
            : t('Pierde el acceso a todos tus aparatos y se para lo que esté enviando.', 'It loses access to all your devices, and whatever it is sending stops.')
        }
        action={t('Quitar', 'Remove')}
        run={() => api.revokeIntegration(device.id, id)}
        onDone={() => onSaved(t('Acceso quitado', 'Access removed'))}
        onClose={() => setRevoking(false)}
      />
    );
  return (
    <Sheet title={name} onClose={onClose}>
      <p class="whose">
        {returnsTo ?? t('Un programa en un equipo', 'A program on a computer')}
        {!mine && `. ${t(`La autorizó ${who}, y no puede hacer más que esa persona.`, `Authorised by ${who}, and it can do no more than they can.`)}`}
      </p>
      <p class="says">{summary({ grant })}.</p>
      {device.owner &&
        (modes.length ? (
          <GrantFields grant={grant} onChange={setGrant} asked={modes} everyone={device.warn}>
            <Expiry grant={grant} onChange={setGrant} />
          </GrantFields>
        ) : (
          <Expiry grant={grant} onChange={setGrant} />
        ))}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <div class="actions">
        {device.owner && (
          <button class="action" onClick={save} disabled={busy || JSON.stringify(grant) === JSON.stringify(integration.grant)}>
            {busy ? t('Guardando…', 'Saving…') : t('Guardar', 'Save')}
          </button>
        )}
        <button class="plain" onClick={() => setRevoking(true)}>
          {t('Quitar acceso', 'Remove access')}
        </button>
      </div>
    </Sheet>
  );
}
