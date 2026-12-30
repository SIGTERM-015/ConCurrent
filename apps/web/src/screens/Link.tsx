// A link or a key that can still be used: send it, change what it allows on each device, or take it back.
import { grantOn, type Grant, type InvitationChange, type InvitationView } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { ApiError, keyOf, linkOf, type ApiClient, type Device } from '../api/client';
import { explain } from '../api/errors';
import { Field } from '../ui/field';
import { kindLabel, NO_NAME, PAUSED, untilText } from '../ui/format';
import { Icon } from '../ui/icons';
import { t } from '../ui/language';
import { goUp, useHere } from '../ui/leave';
import { May } from '../ui/modes';
import { Row } from '../ui/row';
import { ACCESS, hrefTo, Under } from '../ui/screen';
import { ConfirmSheet } from '../ui/sheet';
import { useShell } from '../ui/shell';
import { Switch } from '../ui/switch';
import { ruleOf } from '../ui/warn';
import { devicesText, Editor, GENERAL, GENERAL_TITLE, heldText, mayUse, samePermission, SAVED, type Level } from './Permissions';
import { summary } from './summary';

export type Kind = InvitationView['kind'];
/** `at` is its place in the addresses of this page: enough to find it, and far from enough to know its code, which is what opens it. An address stays in the history of a browser. */
export type Sent = InvitationView & { spaceId: string; at: string };
export async function sentOf(spaceId: string, link: InvitationView): Promise<Sent> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(link.code ?? link.id)));
  return { ...link, spaceId, at: [...hash.slice(0, 3)].map((byte) => byte.toString(16).padStart(2, '0')).join('') };
}

export const linkName = ({ name, kind }: Pick<InvitationView, 'name' | 'kind'>) => name ?? (kind === 'member' ? NO_NAME : kindLabel[kind]);
const isHeld = (link: InvitationView) => link.devices.every((device) => grantOn(link, device).paused);
/** What it is doing now: nobody used it yet, or until when it works. */
function stateText(link: InvitationView) {
  const { kind, grant } = link;
  const until = grant.expiresAt && untilText(grant.expiresAt);
  return [isHeld(link) && PAUSED, kind === 'member' && t('Sin usar', 'Not used yet'), until || (kind !== 'member' && t('No caduca', 'Never expires'))].filter(Boolean).join(' · ');
}


/** The same for a list, where a link that is on and has no end needs no words. */
function noteText(link: InvitationView) {
  const { kind, grant } = link;
  return [isHeld(link) && PAUSED, kind === 'member' && t('Sin usar', 'Not used yet'), grant.expiresAt && untilText(grant.expiresAt)].filter(Boolean).join(' · ');
}

/** Left out when no device has another. */
export const withOwn = (own: Record<string, Grant>) => (Object.keys(own).length > 0 ? { own } : {});

/** The links of a list. `devices` are all those of the owner. */
export function LinkRows({ api, links, devices, onChanged }: { api: ApiClient; links: readonly Sent[]; devices: readonly Device[]; onChanged: () => Promise<void> }) {
  const { toast } = useShell();
  const turn = async ({ spaceId, id }: Sent, on: boolean) => {
    await api.pauseInvitation(spaceId, id, !on).catch((e) => toast(explain(e)));
    await onChanged();
  };
  /** Which ones it is for, when it is not for all, and what it is doing. */
  const noteOf = (link: Sent) => [link.devices.length < devices.length && devicesText(devices.filter((d) => link.devices.includes(d.id)), devices), noteText(link)].filter(Boolean).join(' · ');
  return (
    <div class="rows">
      {links.map((link) => (
        <Row
          key={link.id}
          lead={<Icon name={link.kind === 'key' ? 'key' : 'link'} class="lead" />}
          title={linkName(link)}
          note={noteOf(link)}
          off={isHeld(link)}
          to={hrefTo('access', 'link', link.at)}
          // Nobody has used the link of one person yet, so there is nobody to turn off.
          control={link.kind !== 'member' && <Switch label={mayUse(linkName(link))} on={!isHeld(link)} onTurn={(on) => turn(link, on)} />}
        />
      ))}
    </div>
  );
}

const COPY = t('Copiar', 'Copy');
const COPIED = t('Copiado', 'Copied');

type Props = {
  api: ApiClient;
  link: Sent;
  /** All the devices of the owner. */
  devices: readonly Device[];
  /** What comes after this link in the address: a device, or `general`. */
  at: readonly string[];
  /** Reads it again. It fails when it is gone. */
  fresh: () => Promise<Sent>;
  onChanged: () => Promise<void>;
  /** In the place of what is on screen when it could not be read again. What somebody is writing stays: it is read before it is saved. */
  problem: ComponentChildren;
};

export function Link({ api, link, devices, at, fresh, onChanged, problem }: Props) {
  const { toast } = useShell();
  const [copied, setCopied] = useState('');
  const [revoking, setRevoking] = useState(false);
  const here = useHere();
  const { id, code, spaceId, kind, grant, own } = link;
  const key = kind === 'key';
  const name = linkName(link);
  const opens = devices.filter((d) => link.devices.includes(d.id));
  const has = (d: Device, on = own) => Object.hasOwn(on, d.id);
  /** With one device there is one permission, and it is the general one. */
  const levels = opens.length > 1 || opens.some((d) => has(d));
  const up = hrefTo('access', 'link', link.at);
  const back = { to: up, label: name };
  const save = async (change: InvitationChange) => {
    await api.changeInvitation(spaceId, id, change);
    toast(SAVED);
    await onChanged();
  };

  if (at[0] === 'general') {
    const levelOf = ({ grant, own }: Sent): Level => {
      // When it ends is of the whole link, so a new end reaches the devices with a permission of their own too.
      const ends = (next: Grant) => (next.expiresAt === grant.expiresAt ? {} : { expiresAt: next.expiresAt });
      return {
        now: grant,
        ...(levels && {
          changes: (next: Grant) =>
            opens.map((d) => ({ name: d.name, now: grantOn({ grant, own }, d.id), next: has(d, own) ? { ...own[d.id]!, ...ends(next) } : next })).filter((one) => !samePermission(one.now, one.next)),
        }),
        save: (next) => save({ grant: next, ...withOwn(Object.fromEntries(Object.entries(own).map(([device, one]) => [device, { ...one, ...ends(next) }]))) }),
      };
    };
    const follow = opens.filter((d) => !has(d));
    return (
      <Editor
        key="general"
        back={back}
        title={levels ? GENERAL_TITLE : (opens[0]?.name ?? GENERAL_TITLE)}
        level={levelOf(link)}
        fresh={async () => levelOf(await fresh())}
        everyone={ruleOf(follow.length ? follow : opens)}
      />
    );
  }
  const device = levels && opens.find((d) => d.id === at[0]);
  if (device) {
    const levelOf = ({ grant, own }: Sent): Level => {
      const { [device.id]: mine, ...others } = own;
      return {
        now: mine ?? grant,
        save: (next) => save({ grant, own: { ...others, [device.id]: next } }),
        general: { grant, use: () => save({ grant, ...withOwn(others) }) },
      };
    };
    return <Editor key={device.id} back={back} title={device.name} level={levelOf(link)} fresh={async () => levelOf(await fresh())} follows={!has(device)} everyone={ruleOf([device])} ends={false} />;
  }

  if (problem)
    return (
      <Under class="people" back={ACCESS} title={name}>
        {problem}
      </Under>
    );
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => setCopied(text), () => toast(t('No se ha podido copiar. Cópialo a mano.', 'Could not copy it. Copy it by hand.')));
  return (
    <Under class="people" back={ACCESS} title={name}>
      <p class="says">{[kind === 'guest' && t('Cualquiera que tenga el enlace', 'Anyone with the link'), stateText(link), code === null && t('No se puede copiar', 'Cannot be copied')].filter(Boolean).join(' · ')}</p>
      {code === null ? null : key ? (
        ([[t('Clave', 'Key'), keyOf(code)], [t('Dirección de la API', 'API address'), `${location.origin}/api/v1`], ['OpenAPI', `${location.origin}/openapi.json`], [t('Dirección MCP, para una IA', 'MCP address, for an AI'), `${location.origin}/mcp`]] as const).map(([label, value]) => (
          <div class="between" key={label}>
            <Field label={label} grow value={value} />
            <button class="plain" aria-label={`${COPY} ${label}`} onClick={() => copy(value)}>
              {copied === value ? COPIED : COPY}
            </button>
          </div>
        ))
      ) : (
        <>
          <p class="code">{code}</p>
          <Field value={linkOf(code)} aria-label={t('Enlace de invitación', 'Invitation link')} />
          <div class="actions">
            {'share' in navigator && (
              // Closing the share menu without choosing is not a failure.
              <button class="action" onClick={() => navigator.share({ url: linkOf(code) }).catch(() => {})}>
                {t('Enviar', 'Send')}
              </button>
            )}
            <button class={'share' in navigator ? 'plain' : 'action'} onClick={() => copy(linkOf(code))}>
              {copied ? COPIED : COPY}
            </button>
          </div>
        </>
      )}
      <h2 class="section-title">{t('Permisos', 'Permissions')}</h2>
      <div class="rows">
        {levels && <Row to={`${up}/general`} title={GENERAL} end={<May grants={[grant]} says={summary({ grant: { ...grant, paused: undefined } })} />} />}
        {opens.map((d) => (
          <Row key={d.id} to={`${up}/${levels ? encodeURIComponent(d.id) : 'general'}`} title={d.name} end={<May grants={[grantOn(link, d.id)]} says={heldText({ ...grantOn(link, d.id), paused: undefined }, levels && !has(d))} />} />
        ))}
      </div>
      <div class="actions">
        <button class="plain" onClick={() => setRevoking(true)}>
          {t('Anular', 'Revoke')}
        </button>
      </div>
      {revoking && (
        <ConfirmSheet
          title={key ? t('Anular la clave', 'Revoke the key') : t('Anular el enlace', 'Revoke the link')}
          text={kind === 'member' ? t('Nadie podrá entrar con él.', 'Nobody will be able to use it.') : t('Deja de funcionar y se para lo que esté enviando.', 'It stops working, and so does whatever it is sending.')}
          action={t('Anular', 'Revoke')}
          run={() =>
            api.revokeInvitation(spaceId, id).then(
              () => toast(key ? t('Clave anulada', 'Key revoked') : t('Enlace anulado', 'Link revoked')),
              (e) => {
                // Whoever took it is among the people now.
                if (!(e instanceof ApiError && e.code === 'invitation_used')) throw e;
                toast(t('Ya lo ha usado alguien', 'Somebody already used it'));
              },
            )
          }
          onDone={() => {
            if (here.current) goUp(ACCESS.to);
            void onChanged();
          }}
          onClose={() => setRevoking(false)}
        />
      )}
    </Under>
  );
}
