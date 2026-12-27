// What an account shows while there is nothing to control. Nobody needs a device of their own to be here.
import { useState } from 'preact/hooks';
import { invitationPath } from '../auth';
import { printURL } from '../ui/ink';
import { t } from '../ui/language';
import { Sheet } from '../ui/sheet';

export function Bienvenida({ onAdd }: { onAdd: () => void }) {
  return (
    <section class="side setup" aria-labelledby="hola-title">
      <img class="setup-print" src={printURL()} alt="" />
      <h1 id="hola-title">
        {t(<>¿Qué vas a <i>controlar</i>?</>, <>What will you <i>control</i>?</>)}
      </h1>
      <button class="action big" onClick={onAdd}>
        {t('Añadir un aparato', 'Add a device')}
      </button>
      <p class="or">{t('o', 'or')}</p>
      <CodeForm />
    </section>
  );
}

/** Takes the code of an invitation, or its whole link. */
export function CodeForm() {
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const path = invitationPath(typed, location.origin);
        if (path) location.assign(path);
        else setError(t('Ese código no es válido. Son 12 letras y números.', 'That code is not valid. It has 12 letters and numbers.'));
      }}
    >
      <label class="ink-field">
        <span>{t('Código de invitación', 'Invitation code')}</span>
        <input
          class="ink-input"
          required
          autoComplete="off"
          autoCapitalize="characters"
          spellcheck={false}
          placeholder="XXXX-XXXX-XXXX"
          value={typed}
          onInput={(e) => (setTyped(e.currentTarget.value), setError(''))}
        />
        <small>{t('Para usar el aparato de otra persona. También vale el enlace.', "To use someone else's device. The link works too.")}</small>
      </label>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <button class="plain big" type="submit">
        {t('Usar código', 'Use code')}
      </button>
    </form>
  );
}

export function CodeSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title={t('Usar una invitación', 'Use an invitation')} onClose={onClose}>
      <CodeForm />
    </Sheet>
  );
}
