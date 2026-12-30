// Inviting, one question on each screen: who it is for, to which devices, its name and what it allows. A key is made with the same steps.
import { GrantSchema, InvitationSchema, type Grant, type Invitation, type InvitationView } from '@concurrent/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { z } from 'zod';
import { ApiError, type ApiClient, type Device } from '../api/client';
import { CheckRow } from '../ui/check';
import { Field, NAMED } from '../ui/field';
import { kindLabel, listText } from '../ui/format';
import { t } from '../ui/language';
import { endSteps, useHere } from '../ui/leave';
import { May } from '../ui/modes';
import { Failure } from '../ui/notice';
import { Row } from '../ui/row';
import { useSaving } from '../ui/saving';
import { type Back, hrefTo, Under } from '../ui/screen';
import { storedJson } from '../ui/stored';
import { SelectRow } from '../ui/select';
import { OPTIONAL, ruleOf } from '../ui/warn';
import { sentOf, withOwn, type Kind, type Sent } from './Link';
import { BAD_SCHEDULE, Editor, Expiry, GrantFields, heldText, NO_ACCESS, samePermission } from './Permissions';

const LASTS = [
  { value: 0, label: t('Hasta anularlo', 'Until revoked') },
  { value: 1, label: t('1 hora', '1 hour') },
  { value: 4, label: t('4 horas', '4 hours') },
  { value: 12, label: t('12 horas', '12 hours') },
  { value: 24, label: t('1 día', '1 day') },
  { value: 72, label: t('3 días', '3 days') },
];
/** What is already chosen. */
const DraftSchema = z.object({
  kind: InvitationSchema.shape.kind.optional(),
  devices: z.array(z.string()).optional(),
  /** Empty when they went on without one. */
  name: z.string().optional(),
  /** The name of the owner, when they have none yet. */
  mine: z.string().default(''),
  grant: GrantSchema.default(NO_ACCESS),
  /** The devices with a permission of their own. */
  own: z.record(z.string(), GrantSchema).default({}),
  /** How long a public link or a key lasts. 0 has no end. */
  hours: z.number().default(0),
  /** The last try to make it, whose answer may never have come: when, which links there were before, by their place, and what was chosen. */
  sent: z.object({ at: z.number(), there: z.array(z.string()), choices: z.string(), invitation: InvitationSchema }).optional(),
  /** Where the link that it became is. */
  made: z.string().optional(),
});
type Draft = z.infer<typeof DraftSchema>;

/** One for each person and place, and only in this tab: a reload keeps it, and another visit starts anew. */
const draftOf = (userId: string, base: readonly string[]) => storedJson(`concurrent.invite.${userId}.${base.join('/')}`, DraftSchema, DraftSchema.parse({}), 'sessionStorage');
/** For the screen that the steps open from. What was left half done must not come back for somebody else. */
export const forgetDraft = (userId: string, base: readonly string[]) => void draftOf(userId, base).write(null);

/** By then the server is done with a request whose answer never came. */
const SETTLED_MS = 5000;
const isOf = (link: InvitationView, { kind, name, devices, grant, own = {} }: Invitation) =>
  link.kind === kind &&
  link.name === (name ?? null) &&
  [...link.devices].sort().join() === [...devices].sort().join() &&
  samePermission(link.grant, grant) &&
  Object.keys(link.own).sort().join() === Object.keys(own).sort().join() &&
  Object.entries(own).every(([device, one]) => samePermission(link.own[device]!, one));

const BY_DEVICE = t('Por aparato', 'By device');

type Step = 'kind' | 'devices' | 'name' | 'permissions';

type Props = {
  api: ApiClient;
  /** Who is inviting. */
  userId: string;
  /** The devices that it can be for. With one there is nothing to choose. */
  devices: readonly Device[];
  /** When it is settled already, as for a key. */
  kind?: Kind;
  /** The address of the first step, and what comes after it now. */
  base: readonly string[];
  at: readonly string[];
  /** The screen that the steps open from. */
  back: Back;
  /** The link is there. Its screen comes next. */
  onMade?: (link: Sent) => void;
};

export function Invite({ api, userId, devices, kind: only, base, at, back: from, onMade }: Props) {
  const stored = draftOf(userId, base);
  const [draft, setDraft] = useState(stored.read);
  const latest = useRef(draft);
  const here = useHere();
  const choose = (change: Partial<Draft>) => {
    // Somebody left while the link was being made. It is in the list, and the next one starts anew.
    if (!here.current) return;
    const next = { ...latest.current, ...change };
    latest.current = next;
    setDraft(next);
    stored.write(next);
  };
  const { busy, error, setError, run } = useSaving();

  const kind = only ?? draft.kind;
  const chosen = devices.length === 1 ? devices : devices.filter((d) => draft.devices?.includes(d.id));
  const spaceId = chosen[0]?.spaceId;
  const steps = ([!only && 'kind', devices.length > 1 && 'devices', 'name', 'permissions'] as const).filter((step): step is Step => step !== false);
  const lacks: Record<Step, boolean> = { kind: !kind, devices: !chosen.length, name: draft.name === undefined || (kind === 'member' && !draft.name), permissions: true };
  const hrefOf = (step: Step) => hrefTo(...base, ...(step === steps[0] ? [] : [step]));
  /** Nobody gets to a step before the ones above it have their answer. */
  const asked = Math.max(0, steps.indexOf(at[0] as Step));
  const step = steps[Math.min(asked, steps.findIndex((one) => lacks[one]))]!;
  const next = () => (location.hash = hrefOf(steps[steps.indexOf(step) + 1]!));

  const place = at.join('/');
  useEffect(() => void (draft.made && endSteps(hrefTo(...base), hrefTo('access', 'link', draft.made))), [draft.made]);
  useEffect(() => void (draft.made || step === steps[asked] || location.replace(hrefOf(step))), [place, step]);
  if (draft.made) return null;

  const titles: Record<Step, string> = { kind: t('Invitar', 'Invite'), devices: t('Aparatos', 'Devices'), name: t('Nombre', 'Name'), permissions: t('Permisos', 'Permissions') };
  // A key has no step for who it is for, which is the one that says what is being made.
  if (only === 'key') titles[steps[0]!] = t('Nueva clave', 'New key');
  const above = steps[steps.indexOf(step) - 1];
  const screen = { class: 'people', back: above ? { to: hrefOf(above), label: titles[above] } : from };

  if (step === 'kind') {
    const row = (one: Kind, note: string) => (
      <Row title={kindLabel[one]} note={note} opens onTap={() => (choose({ kind: one, ...(one !== draft.kind && { grant: { ...draft.grant, expiresAt: undefined } }) }), next())} />
    );
    return (
      <Under {...screen} title={titles.kind}>
        <div class="rows">
          {row('member', t('Con su cuenta', 'With their account'))}
          {row('guest', t('Cualquiera que tenga el enlace', 'Anyone with the link'))}
        </div>
      </Under>
    );
  }

  if (step === 'devices') {
    const ids = chosen.map((d) => d.id);
    const spaces = [...new Set(devices.map((d) => d.spaceId))];
    return (
      <Under {...screen} title={titles.devices}>
        <form onSubmit={(e) => (e.preventDefault(), next())}>
          {/* A link is of one space, so its devices are too. */}
          {spaces.map((space) => {
            const here = devices.filter((d) => d.spaceId === space);
            const other = spaceId !== undefined && spaceId !== space;
            const all = here.every((d) => ids.includes(d.id));
            return (
              <fieldset class="picks" key={space} disabled={other}>
                <legend class="visually-hidden">{t('Aparatos', 'Devices')}</legend>
                {here.length > 1 && (
                  <CheckRow class="formrow all" name={t('Todos', 'All')} checked={all} onChange={() => choose({ devices: all ? [] : here.map((d) => d.id) })} />
                )}
                {here.map((d) => (
                  <CheckRow class="formrow" key={d.id} name={d.name} checked={ids.includes(d.id)} onChange={(e) => choose({ devices: e.currentTarget.checked ? [...ids, d.id] : ids.filter((id) => id !== d.id) })} />
                ))}
              </fieldset>
            );
          })}
          <Next disabled={!ids.length} />
        </form>
      </Under>
    );
  }

  if (step === 'name')
    return (
      <Under {...screen} title={titles.name}>
        <NameStep kind={kind!} name={draft.name} mine={kind !== 'key' && chosen[0]!.ownerName === null ? draft.mine : null} onNext={(answer) => (choose(answer), next())} />
      </Under>
    );

  const levels = chosen.length > 1;
  /** Only what this screen shows can be sent: nothing for a device that is not chosen any more. */
  const own = Object.fromEntries(levels ? chosen.flatMap((d) => (Object.hasOwn(draft.own, d.id) ? [[d.id, draft.own[d.id]!] as const] : [])) : []);
  const { grant, hours } = draft;
  const permissions = hrefOf('permissions');

  const each = hrefTo(...base, 'permissions', 'devices');
  if (levels && at[1] === 'devices')
    return (
      <Under class="people" back={{ to: permissions, label: titles.permissions }} title={BY_DEVICE}>
        <div class="rows">
          {chosen.map((d) => (
            <Row key={d.id} to={`${permissions}/${encodeURIComponent(d.id)}`} title={d.name} end={<May grants={[own[d.id] ?? grant]} says={heldText(own[d.id] ?? grant, !own[d.id])} />} />
          ))}
        </div>
      </Under>
    );
  const device = levels && chosen.find((d) => d.id === at[1]);
  if (device) {
    const { [device.id]: mine, ...others } = draft.own;
    return (
      <Editor
        key={device.id}
        back={{ to: each, label: BY_DEVICE }}
        title={device.name}
        level={{
          now: { ...(mine ?? grant), expiresAt: undefined },
          save: async (one) => choose({ own: { ...others, [device.id]: { ...one, expiresAt: undefined } } }),
          general: { grant, use: async () => choose({ own: others }) },
        }}
        follows={!mine}
        everyone={ruleOf([device])}
        ends={false}
      />
    );
  }

  const submit = () => {
    if (!GrantSchema.safeParse(grant).success) return setError(BAD_SCHEDULE);
    // The whole link ends at once.
    const ends = { expiresAt: kind === 'member' ? grant.expiresAt : hours > 0 ? new Date(Date.now() + hours * 3_600_000).toISOString() : undefined };
    const name = draft.name?.trim();
    const invitation = InvitationSchema.parse({
      kind,
      ...(name && { name }),
      grant: { ...grant, ...ends },
      devices: chosen.map((d) => d.id),
      ...withOwn(Object.fromEntries(Object.entries(own).map(([id, one]) => [id, { ...one, ...ends }]))),
    });
    const choices = JSON.stringify([kind, name, invitation.devices, grant, own, hours]);
    void run(async () => {
      if (kind !== 'key' && chosen[0]!.ownerName === null && draft.mine.trim()) await api.renameMember(spaceId!, userId, draft.mine.trim());
      const { sent } = latest.current;
      const read = async () => Promise.all((await api.links(spaceId!)).map((link) => sentOf(spaceId!, link)));
      let links = await read();
      const before = () => sent && links.find((link) => !sent.there.includes(link.at) && isOf(link, sent.invitation));
      // The answer to the last try never came, so it may be about to appear.
      while (sent && !before() && Date.now() < sent.at + SETTLED_MS) {
        await new Promise((done) => setTimeout(done, 500));
        links = await read();
      }
      let link: InvitationView | undefined = before();
      if (link && sent!.choices !== choices) {
        // Nobody has seen it, and it allows something else.
        await api.revokeInvitation(spaceId!, link.id);
        links = links.filter((one) => one !== link);
        link = undefined;
      }
      if (!link) {
        choose({ sent: { at: Date.now(), there: links.map((one) => one.at), choices, invitation } });
        link = await api.inviteTo(spaceId!, invitation).catch((e) => {
          // The server said no, so there is none. When it breaks there may be one.
          if (e instanceof ApiError && e.status < 500) choose({ sent: undefined });
          throw e;
        });
      }
      const made = await sentOf(spaceId!, link);
      onMade?.(made);
      choose({ made: made.at });
    });
  };
  return (
    <Under {...screen} title={titles.permissions}>
      <form onSubmit={(e) => (e.preventDefault(), submit())}>
        <GrantFields grant={grant} onChange={(changed: Grant) => choose({ grant: changed })} everyone={ruleOf(levels ? withoutOwn(chosen, own) : chosen)}>
          {kind === 'member' && <Expiry grant={grant} onChange={(changed) => choose({ grant: changed })} />}
        </GrantFields>
        {kind !== 'member' && (
          <SelectRow title={t('Dura', 'Lasts')} options={LASTS} value={hours} onPick={(hours) => choose({ hours })} />
        )}
        {levels && (
          <div class="rows apart">
            {/* It names the ones that do not follow what is above. */}
            <Row to={each} title={BY_DEVICE} note={listText(chosen.filter((d) => own[d.id]).map((d) => d.name))} />
          </div>
        )}
        <Failure text={error} />
        <button class="action big" type="submit" disabled={busy}>
          {busy ? t('Creando…', 'Creating…') : kind === 'key' ? t('Crear clave', 'Create key') : t('Crear enlace', 'Create link')}
        </button>
      </form>
    </Under>
  );
}

/** The devices that the general permission is for, or all of them when it is for none. */
function withoutOwn(devices: readonly Device[], own: Record<string, Grant>) {
  const follow = devices.filter((d) => !own[d.id]);
  return follow.length ? follow : devices;
}

function Next({ disabled = false }: { disabled?: boolean }) {
  return (
    <div class="actions">
      <button class="action" type="submit" disabled={disabled}>
        {t('Seguir', 'Next')}
      </button>
    </div>
  );
}

/** `mine` is what the owner calls themselves, and null when that is not asked. */
function NameStep({ kind, name: before = '', mine: mineBefore, onNext }: { kind: Kind; name: string | undefined; mine: string | null; onNext: (answer: { name: string; mine?: string }) => void }) {
  const [name, setName] = useState(before);
  const [mine, setMine] = useState(mineBefore ?? '');
  return (
    <form onSubmit={(e) => (e.preventDefault(), onNext({ name: name.trim(), ...(mineBefore !== null && { mine: mine.trim() }) }))}>
      <Field
        label={kind === 'member' ? t('Su nombre', 'Their name') : kind === 'guest' ? t('Nombre del enlace', 'Link name') : t('Nombre de la clave', 'Key name')}
        {...NAMED}
        required={kind === 'member'}
        placeholder={kind === 'member' ? '' : OPTIONAL}
        value={name}
        onInput={setName}
      />
      {mineBefore !== null && <Field label={t('Tu nombre', 'Your name')} maxLength={40} placeholder={OPTIONAL} value={mine} onInput={setMine} />}
      <Next />
    </form>
  );
}
