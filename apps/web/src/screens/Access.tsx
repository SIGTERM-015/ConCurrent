// Who and what may use the devices of this person, and how far they may go: people first, and then what is not a person.
import { isOver } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { ApiError, type ApiClient, type Device } from '../api/client';
import { explain } from '../api/errors';
import { useRead } from '../api/kept';
import { printURL } from '../ui/ink';
import { t } from '../ui/language';
import { May } from '../ui/modes';
import { Failure, Loading, NotLoaded } from '../ui/notice';
import { Row } from '../ui/row';
import { ACCESS, Heading, hrefTo, Under } from '../ui/screen';
import { useShell } from '../ui/shell';
import { Switch } from '../ui/switch';
import { Link, LinkRows, sentOf, type Sent } from './Link';
import { Integrations } from './Integrations';
import { forgetDraft, Invite } from './Invite';
import { mayUse } from './Permissions';
import { mayNow, nameOf, nowText, onOf, Person, whereText, type Who } from './Person';

const INVITE = ['access', 'invite'];
const KEY = ['access', 'key'];

export type Read = { people: Who[]; links: Sent[] };
/** Everyone and every link of the spaces of these devices. */
export async function readAll(api: ApiClient, devices: readonly Device[]): Promise<Read> {
  const spaces = await Promise.all(
    [...new Set(devices.map((d) => d.spaceId))].map(async (spaceId) => {
      const [people, links] = await Promise.all([api.people(spaceId), api.links(spaceId)]);
      return { people, links: await Promise.all(links.map((link) => sentOf(spaceId, link))), spaceId };
    }),
  );
  const people = new Map<string, Who>();
  for (const { spaceId, people: here } of spaces)
    for (const { grant, devices: on, ...who } of here) {
      // The owner needs no permission.
      if (who.kind === 'owner') continue;
      const one = people.get(who.userId) ?? { ...who, spaces: [] };
      people.set(who.userId, { ...one, name: one.name ?? who.name, spaces: [...one.spaces, { spaceId, grant, devices: on }] });
    }
  return {
    people: [...people.values()].sort((a, b) => Number(a.name === null) - Number(b.name === null) || nameOf(a).localeCompare(nameOf(b))),
    links: spaces.flatMap(({ links }) => links),
  };
}

type Props = {
  api: ApiClient;
  userId: string;
  /** All the devices that this person owns. There is at least one. */
  devices: Device[];
  /** Those, and the ones of others that they may use. */
  all: readonly Device[];
  /** What comes after `#/access/`. */
  at: readonly string[];
  /** What others share with this person. */
  shared: ComponentChildren;
  /** Something about the devices changed. */
  onChange: () => Promise<unknown>;
};

export function Access({ api, userId, devices, all, at, shared: theirs, onChange }: Props) {
  const { toast } = useShell();
  const { read, current, error, fresh, load, put } = useRead<Read>(api, 'access', () => readAll(api, devices));
  /** Where holding everyone back, or letting them on again, did not work. */
  const [stuck, setStuck] = useState('');
  const [screen, id, ...rest] = at;
  // Also when someone else changed something here, such as their answer to being told, and on going from one screen to another.
  useEffect(() => void load(), [devices, screen]);

  const steps = [INVITE, KEY].find((base) => base[1] === screen);
  useEffect(() => [INVITE, KEY].forEach((base) => base === steps || forgetDraft(userId, base)), [steps]);
  if (steps)
    return (
      <Invite
        api={api}
        userId={userId}
        key={screen}
        devices={devices}
        {...(steps === KEY && { kind: 'key' })}
        base={steps}
        at={at.slice(1)}
        back={ACCESS}
        onMade={(link) => {
          put({ people: read?.people ?? [], links: [link, ...(read?.links ?? []).filter((one) => one.id !== link.id)] });
          void load();
          // The invitation may have given the owner a name.
          void onChange();
        }}
      />
    );

  const opened = screen === 'person' || screen === 'link';
  if (opened && !current && !error)
    return (
      <Under class="people" back={ACCESS} title={t('Cargando', 'Loading')}>
        {null}
      </Under>
    );
  const problem = error && <NotLoaded why={error} retry={load} />;
  /** One of them as it is by now. */
  const again = async <T,>(find: (read: Read) => T | undefined) => {
    const now = find(await fresh());
    if (!now) throw new ApiError(404, 'not_found');
    return now;
  };
  if (current && screen === 'person') {
    const find = ({ people }: Read) => people.find((one) => one.userId === id);
    const who = find(read!);
    if (who) return <Person key={who.userId} api={api} who={who} devices={devices} at={rest} fresh={() => again(find)} onChanged={load} problem={problem} />;
  }
  if (current && screen === 'link') {
    const find = ({ links }: Read) => links.find((one) => one.at === id);
    const link = find(read!);
    if (link) return <Link key={link.id} api={api} link={link} devices={devices} at={rest} fresh={() => again(find)} onChanged={load} problem={problem} />;
  }
  // What did not load may not be so any more.
  const people = error ? undefined : read?.people.filter((who) => who.kind === 'member');
  const links = (!error && read?.links.filter((link) => link.kind !== 'key')) || [];

  /** Everyone, on every device, at once. */
  const hold = async (paused: boolean) => {
    // A pause that ends by itself becomes one that does not.
    const some = devices.filter((d) => (paused ? !d.paused || d.pausedUntil !== null : d.paused));
    const failed = (await Promise.all(some.map((d) => api.updateDevice(d.id, { paused }).then(() => [], (e) => [`${d.name}: ${explain(e)}`])))).flat();
    setStuck(failed.join(' '));
    if (!failed.length) toast(paused ? t('Todos en pausa', 'Everyone paused') : t('Todos reanudados', 'Everyone resumed'));
    await onChange();
  };
  /** One person, on every device at once. */
  const turn = async ({ userId }: Who, on: boolean) => {
    await api.pausePerson(userId, !on).catch((e) => toast(explain(e)));
    await load();
  };
  /** Webhooks and keys count too: a pause holds everything back. */
  const nobody = !error && read?.people.length === 0 && read.links.length === 0;
  return (
    <section class="side people" aria-labelledby="access-title">
      <Heading id="access-title" title={ACCESS.label} />
      <div class="actions">
        <a class="action" href={hrefTo(...INVITE)}>
          {t('Invitar', 'Invite')}
        </a>
        {/* Also while the list does not load. */}
        {!nobody && devices.some((d) => !d.paused) && (
          <button class="plain" onClick={() => void hold(true)}>
            {t('Pausar a todos', 'Pause everyone')}
          </button>
        )}
        {devices.some((d) => d.paused) && (
          <button class="plain" onClick={() => void hold(false)}>
            {t('Reanudar a todos', 'Resume everyone')}
          </button>
        )}
      </div>
      <Failure text={stuck} />
      <div inert={!current && !error}>
        <h2 class="section-title">{t('Personas', 'People')}</h2>
        <div class="rows">
          {problem ? (
            problem
          ) : !people ? (
            <Loading />
          ) : !people.length ? (
            <p class="sub pad">{t('Nadie todavía', 'Nobody yet')}</p>
          ) : (
            people.map((who, i) => {
              const now = mayNow(onOf(who), devices);
              // What has ended is renewed on the screen of the person.
              const lasting = onOf(who).filter(({ grant }) => !isOver(grant));
              return (
                <Row
                  key={who.userId}
                  lead={<img class={'mini' + (i % 2 ? ' alt' : '')} src={printURL()} alt="" />}
                  title={nameOf(who)}
                  note={whereText(onOf(who), devices)}
                  end={<May grants={now} says={nowText(now)} />}
                  off={!now.length}
                  to={hrefTo('access', 'person', who.userId)}
                  control={lasting.length ? <Switch label={mayUse(nameOf(who))} on={lasting.some(({ grant }) => !grant.paused)} onTurn={(on) => turn(who, on)} /> : undefined}
                />
              );
            })
          )}
        </div>
        {links.length > 0 && (
          <>
            <h3 class="visually-hidden">{t('Enlaces', 'Links')}</h3>
            <LinkRows api={api} links={links} devices={devices} onChanged={load} />
          </>
        )}
      </div>
      {theirs}
      {!error && (
        <Integrations
          api={api}
          devices={all}
          owner={read && { keys: read.links.filter((link) => link.kind === 'key'), people: read.people, current }}
          asked={screen === 'integrations'}
          onChanged={load}
        />
      )}
    </section>
  );
}

