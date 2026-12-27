import type { HistoryView, UseView } from '@concurrent/core';
import { useEffect, useState } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { explain } from '../api/errors';
import { useKept } from '../api/kept';
import { dayText, lengthText, modeLabel, percent, shortTime } from '../ui/format';
import { t } from '../ui/language';
import { Sheet } from '../ui/sheet';

const UNNAMED = { owner: t('Tú', 'You'), member: t('Sin nombre', 'No name'), guest: t('Enlace público', 'Public link'), key: t('Clave de API', 'API key') };
function whoText({ who, name, app }: UseView) {
  const person = who === 'owner' ? UNNAMED.owner : (name ?? UNNAMED[who]);
  return app ? t(`${person} con ${app}`, `${person} with ${app}`) : person;
}
const whatText = ({ mode, intensity }: UseView) => `${modeLabel[mode]} ${percent(intensity)}`;

/** Newest first, so the uses of a day are together. */
function byDay(uses: readonly UseView[]) {
  const days: { day: string; uses: UseView[] }[] = [];
  for (const use of uses) {
    const day = dayText(use.at);
    const last = days.at(-1);
    if (last?.day === day) last.uses.push(use);
    else days.push({ day, uses: [use] });
  }
  return days;
}

/** Who used the device, when and how. Only for its owner. */
export function Historial({ api, device }: { api: ApiClient; device: Device }) {
  const [read, setRead] = useKept<HistoryView>(api, `history/${device.id}`);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = async (before?: HistoryView) => {
    setBusy(true);
    setError('');
    try {
      const page = await api.history(device.id, before?.next ?? undefined);
      setRead(before ? { uses: [...before.uses, ...page.uses], next: page.next } : page);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => void load(), [device]);
  const last = read?.uses[0];
  return (
    <>
      <button
        class="row"
        onClick={() => {
          setOpen(true);
          void load();
        }}
      >
        <span class="text">
          <strong>{t('Historial', 'History')}</strong>
          <small>{last ? `${whoText(last)} · ${whatText(last)}` : t('Quién lo ha usado y cuándo.', 'Who used it, and when.')}</small>
        </span>
        <span class="arrow" aria-hidden="true">
          ↗
        </span>
      </button>
      {open && (
        <Sheet title={t('Historial', 'History')} onClose={() => setOpen(false)}>
          <p>{t('Con la intensidad más alta de cada uso. Se borra a los 30 días.', 'With the highest intensity of each use. It is deleted after 30 days.')}</p>
          {read && byDay(read.uses).map(({ day, uses }) => (
            <section class="day" key={day}>
              <h3>{day}</h3>
              <ul class="rows">
                {uses.map((use) => (
                  <li class="row" key={use.id}>
                    <span class="text">
                      <strong>{whoText(use)}</strong>
                      <small>
                        {whatText(use)}
                        {use.durationMs !== null && ` · ${lengthText(use.durationMs)}`}
                      </small>
                    </span>
                    <time dateTime={use.at}>{shortTime(use.at)}</time>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {error ? (
            <p class="error" role="alert">
              {error}
            </p>
          ) : !read ? (
            <p>{t('Cargando…', 'Loading…')}</p>
          ) : (
            !read.uses.length && <p>{t('Nadie lo ha usado todavía.', 'Nobody has used it yet.')}</p>
          )}
          {read && read.next !== null && (
            <div class="actions">
              <button class="plain" disabled={busy} onClick={() => void load(read)}>
                {t('Ver más', 'Show more')}
              </button>
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}
