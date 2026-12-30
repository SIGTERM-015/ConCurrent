// What an account shows while there is nothing to control. Nobody needs a device of their own to be here.
import { useState } from 'preact/hooks';
import { invitationPath } from '../auth';
import { useStay } from '../control/version';
import { Field } from '../ui/field';
import { printURL } from '../ui/ink';
import { t } from '../ui/language';
import { Failure } from '../ui/notice';
import { hrefTo } from '../ui/screen';

export function Welcome() {
  return (
    <section class="side setup" aria-labelledby="welcome-title">
      <img class="setup-print" src={printURL()} alt="" />
      <h1 id="welcome-title">
        {t(<>¿Qué vas a <i>controlar</i>?</>, <>What will you <i>control</i>?</>)}
      </h1>
      <a class="action big" href={hrefTo('devices', 'add')}>
        {t('Añadir un aparato', 'Add a device')}
      </a>
      <p class="or">{t('o', 'or')}</p>
      <CodeForm />
    </section>
  );
}

/** Takes the code of an invitation, or its whole link. */
export function CodeForm() {
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  useStay(typed !== '');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const path = invitationPath(typed, location.origin);
        if (path) location.assign(path);
        else setError(t('Ese código no es válido. Son 12 letras y números.', 'That code is not valid. It has 12 letters and numbers.'));
      }}
    >
      <Field label={t('Código de invitación', 'Invitation code')} required autoCapitalize="characters" spellcheck={false} placeholder="XXXX-XXXX-XXXX" value={typed} onInput={(next) => (setTyped(next), setError(''))} />
      <Failure text={error} />
      <button class="plain big" type="submit">
        {t('Usar código', 'Use code')}
      </button>
    </form>
  );
}
