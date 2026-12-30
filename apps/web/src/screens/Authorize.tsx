import { GrantSchema, MODES, type ConsentView, type Grant } from '@concurrent/core';
import { useEffect, useState } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { CheckRow } from '../ui/check';
import { Entry, Failed, WayBack } from '../ui/entry';
import { nameFor } from '../ui/format';
import { Brand } from '../ui/icons';
import { t } from '../ui/language';
import { Failure } from '../ui/notice';
import { useSaving } from '../ui/saving';
import { BAD_SCHEDULE, Expiry, GrantFields, NO_ACCESS } from './Permissions';
import { summary } from './summary';

type Asked = { view: ConsentView; devices: Device[] };

/** An integration sent this person here to ask for access. They choose where and up to what, and go back to it. */
export function Authorize({ api, search }: { api: ApiClient; search: string }) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const load = async () => {
    try {
      const [view, devices] = await Promise.all([api.consent(search), api.devices()]);
      setAsked({ view, devices });
      setFailed(null);
    } catch (error) {
      setFailed(error);
    }
  };
  useEffect(() => void ((document.title = `${t('Autorizar', 'Authorise')} · ConCurrent`), load()), []);
  if (failed) return <Failed title={t('No se puede autorizar', 'It cannot be authorised')} error={failed} retry={load} />;
  if (!asked) return <Entry title={t('Cargando', 'Loading')} text="" />;
  return <Consent api={api} search={search} {...asked} />;
}

function Consent({ api, search, view, devices }: Asked & { api: ApiClient; search: string }) {
  const { name, returnsTo, modes, problem, back } = view;
  const [chosen, setChosen] = useState(() => (devices.length === 1 ? devices.map((d) => d.id) : []));
  const [grant, setGrant] = useState<Grant>({ ...NO_ACCESS, ...Object.fromEntries(MODES.map((mode) => [mode, modes.includes(mode)])) });
  const [done, setDone] = useState('');
  const { busy, error, setError, run } = useSaving();

  const submit = () => {
    const checked = GrantSchema.safeParse(grant);
    if (!checked.success) return setError(BAD_SCHEDULE);
    void run(async () => {
      const redirect = await api.authorise(search, { devices: chosen, grant: checked.data });
      setDone(redirect);
      location.assign(redirect);
    });
  };
  const where = returnsTo ? <b>{returnsTo}</b> : t('un programa en este equipo', 'a program on this computer');

  if (done)
    return (
      <WayBack title={t('Autorizado', 'Authorised')} to={done}>
        {t(`Volver a ${name}`, `Back to ${name}`)}
      </WayBack>
    );
  return (
    <main id="main" class="side consent">
      <Brand />
      <h1>{t(<><i>{name}</i> quiere usar tu aparato</>, <><i>{name}</i> wants to use your device</>)}</h1>
      <p class="goes">{t(<>Al terminar vuelves a {where}.</>, <>Afterwards you go back to {where}.</>)}</p>
      {problem ? (
        <Failure text={t(`La integración ha pedido el acceso mal (${problem}). Avisa a quien la hizo.`, `The integration asked for access the wrong way (${problem}). Tell whoever made it.`)} />
      ) : !devices.length ? (
        <p class="intro">{t('No tienes ningún aparato. Añade uno en ConCurrent y vuelve a intentarlo.', 'You have no devices. Add one in ConCurrent and try again.')}</p>
      ) : (
        <form onSubmit={(e) => (e.preventDefault(), submit())}>
          <h2 class="section-title">{t('En qué aparatos', 'On which devices')}</h2>
          {devices.map((d) => (
            <CheckRow class="formrow" key={d.id} name={nameFor(d)} checked={chosen.includes(d.id)} onChange={(e) => setChosen(e.currentTarget.checked ? [...chosen, d.id] : chosen.filter((id) => id !== d.id))} />
          ))}
          <p class="says">{summary({ grant })}.</p>
          {modes.length ? (
            <GrantFields grant={grant} onChange={setGrant} asked={modes}>
              <Expiry grant={grant} onChange={setGrant} />
            </GrantFields>
          ) : (
            <Expiry grant={grant} onChange={setGrant} />
          )}
          <Failure text={error} />
          <button class="action big" type="submit" disabled={busy || !chosen.length}>
            {t('Autorizar', 'Authorise')}
          </button>
        </form>
      )}
      <a class="plain big" href={back}>
        {problem || !devices.length ? t('Volver', 'Go back') : t('No autorizar', 'Do not authorise')}
      </a>
    </main>
  );
}
