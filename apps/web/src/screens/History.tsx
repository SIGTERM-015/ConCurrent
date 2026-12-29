import type { HistoryView, UseView } from '@concurrent/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { explain } from '../api/errors';
import { useKept } from '../api/kept';
import { dayText, kindLabel, lengthText, modeLabel, NO_NAME, pageLabel, percent, shortTime } from '../ui/format';
import { t } from '../ui/language';
import { AGAIN, Failure, Loading } from '../ui/notice';
import { Under } from '../ui/screen';

export const HISTORY = t('Historial', 'History');

const UNNAMED = { owner: t('Tú', 'You'), member: NO_NAME, guest: kindLabel.guest, key: kindLabel.key };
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
export function Uses({ api, device }: { api: ApiClient; device: Device }) {
  const [read, setRead] = useKept<HistoryView>(api, `history/${device.id}`);
  /** What did not load, to ask for it again. */
  const [failed, setFailed] = useState<{ why: string; before: HistoryView | undefined } | null>(null);
  const [busy, setBusy] = useState(false);
  /** Somebody read on: from then on nothing takes the list away under them. */
  const further = useRef(false);
  const load = async (before?: HistoryView) => {
    setBusy(true);
    setFailed(null);
    if (before) further.current = true;
    try {
      const page = await api.history(device.id, before?.next ?? undefined);
      setRead(before ? { uses: [...before.uses, ...page.uses], next: page.next } : page);
    } catch (e) {
      setFailed({ why: explain(e), before });
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => void (further.current || load()), [device]);
  return (
    <Under back={{ to: '#/', label: pageLabel.Control }} title={HISTORY} class="uses">
      {read &&
        byDay(read.uses).map(({ day, uses }) => (
          <section class="day" key={day}>
            <h2>{day}</h2>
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
      {failed ? (
        <Failure text={failed.why} />
      ) : !read ? (
        <Loading />
      ) : (
        !read.uses.length && <p class="intro">{t('Nadie lo ha usado todavía.', 'Nobody has used it yet.')}</p>
      )}
      {failed ? (
        <div class="actions">
          <button class="plain" disabled={busy} onClick={() => void load(failed.before)}>
            {AGAIN}
          </button>
        </div>
      ) : (
        read &&
        read.next !== null && (
          <div class="actions">
            <button class="plain" disabled={busy} onClick={() => void load(read)}>
              {t('Ver más', 'Show more')}
            </button>
          </div>
        )
      )}
    </Under>
  );
}
