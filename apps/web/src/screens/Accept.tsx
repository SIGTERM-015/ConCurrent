import type { InvitationPreview } from '@concurrent/core';
import { Brand } from '../ui/icons';
import { t } from '../ui/language';
import { Failure } from '../ui/notice';
import { useSaving } from '../ui/saving';
import { offers } from './Permissions';

/** Who invites, and what each device allows. */
export function Offer({ invitation }: { invitation: InvitationPreview }) {
  return (
    <>
      <h1>
        {t(<>{invitation.ownerName ?? 'Alguien'} te <i>invita</i></>, <>{invitation.ownerName ?? 'Someone'} <i>invited</i> you</>)}
      </h1>
      <p class="offer">
        {offers(invitation).map((line) => (
          <span key={line}>{line} </span>
        ))}
      </p>
    </>
  );
}

/** A link for one person, opened by somebody who is signed in. Another app or page may have opened it, so only a tap accepts it. */
export function Accept({ invitation, onAccept }: { invitation: InvitationPreview; onAccept: () => Promise<void> }) {
  const { busy, error, run } = useSaving();
  return (
    <main id="main" class="side signin">
      <Brand />
      <Offer invitation={invitation} />
      <Failure text={error} />
      <div class="actions">
        <button class="action" disabled={busy} onClick={() => void run(async () => (await onAccept(), true))}>
          {t('Aceptar', 'Accept')}
        </button>
        <a class="plain" href="/">
          {t('Ahora no', 'Not now')}
        </a>
      </div>
    </main>
  );
}
