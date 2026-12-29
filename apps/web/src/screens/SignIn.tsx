import type { InvitationPreview } from '@concurrent/core';
import { useEffect, useRef } from 'preact/hooks';
import type { Auth } from '../auth';
import { Brand } from '../ui/icons';
import { language, LANGUAGES, setLanguage, t } from '../ui/language';
import { placeInHash } from '../ui/screen';
import { CodeForm } from './Welcome';
import { LegalLinks } from './Legal';
import { offers } from './Permissions';

/** Signed-out view: Clerk's sign-in, in the house colours. With an invitation, who sends it and what it allows. `consent` is on the way to authorising an integration. */
export function SignIn({ auth, invitation, consent }: { auth: Auth; invitation?: InvitationPreview; consent?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const other = language === 'es' ? 'en' : 'es';
  useEffect(() => {
    // The form routes in the hash too, and would take one of our pages for a step of its own.
    if (placeInHash()) history.replaceState(null, '', location.pathname + location.search);
    if (el.current) auth.mountSignIn?.(el.current);
  }, []);
  return (
    <main id="main" class="side signin">
      <Brand />
      {invitation && !invitation.used ? (
        <>
          <h1>
            {t(<>{invitation.ownerName ?? 'Alguien'} te <i>invita</i></>, <>{invitation.ownerName ?? 'Someone'} <i>invited</i> you</>)}
          </h1>
          <p class="offer">
            {offers(invitation).map((line) => (
              <span key={line}>{line} </span>
            ))}
          </p>
          <p class="intro">{t('Entra o crea una cuenta para usarlo. No necesitas tener un aparato.', 'Sign in or create an account to use it. You do not need a device of your own.')}</p>
        </>
      ) : (
        <>
          <h1>{t('Entra', 'Sign in')}</h1>
          <p class="intro">
            {invitation
              ? t('Este enlace ya se ha usado. Si fuiste tú, entra con la misma cuenta.', 'This link was already used. If it was you, sign in with the same account.')
              : consent
                ? t('Después eliges qué puede hacer la integración.', 'Then you choose what the integration can do.')
                : t('Controla tu PiShock u OpenShock, o el de quien te invite.', 'Control your PiShock or OpenShock, or the one of whoever invites you.')}
          </p>
        </>
      )}
      <div ref={el} />
      {!invitation && !consent && (
        <details class="by-hand">
          <summary>{t('Tengo un código de invitación', 'I have an invitation code')}</summary>
          <CodeForm />
        </details>
      )}
      <p class="sub">
        <a href="/?demo">{t('Probar sin cuenta', 'Try it without an account')}</a> ·{' '}
        <button class="quiet" lang={other} onClick={() => setLanguage(other)}>
          {LANGUAGES[other]}
        </button>
      </p>
      <LegalLinks accept />
    </main>
  );
}
