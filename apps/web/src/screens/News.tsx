import { useEffect } from 'preact/hooks';
import { markRead, type News } from '../control/news';
import { dayText, pageLabel } from '../ui/format';
import { language, t } from '../ui/language';
import { Row } from '../ui/row';
import { Under } from '../ui/screen';

export const WHATS_NEW = t('Novedades', 'What’s new');

export function WhatsNew({ all }: { all: News }) {
  useEffect(() => void markRead(all), [all]);
  return (
    <Under back={{ to: '#/', label: pageLabel.Control }} title={WHATS_NEW} class="uses">
      {[...new Set(all.map(({ on }) => on))].map((on) => (
        <section class="day" key={on}>
          {/* At noon, so that it is the same day everywhere. */}
          <h2>{dayText(`${on}T12:00`)}</h2>
          <div class="rows">
            {all.filter((one) => one.on === on).flatMap(({ version, news }) => news.map(({ [language]: one }, i) => <Row key={version + i} title={one.title} note={one.text} />))}
          </div>
        </section>
      ))}
    </Under>
  );
}
