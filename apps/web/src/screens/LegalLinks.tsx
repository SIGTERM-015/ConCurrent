// Whether this server has a privacy page and terms, and the links to them. Only where whoever runs it says how to reach them:
// CONTACT in the Worker, which apps/worker/src/page.ts writes in the page.
import { t } from '../ui/language';

const PAGES = { '/privacy': 'privacy', '/terms': 'terms' } as const;
export type LegalPage = (typeof PAGES)[keyof typeof PAGES];
export const contact = () => document.documentElement.dataset.contact;
export const legalPage = (): LegalPage | null => (contact() ? (PAGES[location.pathname as keyof typeof PAGES] ?? null) : null);

export function LegalLinks({ accept }: { accept?: boolean }) {
  if (!contact()) return null;
  const terms = <a href="/terms">{accept ? t('condiciones', 'terms') : t('Condiciones', 'Terms')}</a>;
  const privacy = <a href="/privacy">{accept ? t('privacidad', 'privacy policy') : t('Privacidad', 'Privacy')}</a>;
  return (
    <p class="sub legal-links">
      {accept ? t(<>Al entrar aceptas las {terms}. Lee también la {privacy}.</>, <>By signing in you accept the {terms}. Read the {privacy} too.</>) : <>{terms} · {privacy}</>}
    </p>
  );
}
