// What an account shows while there is nothing to control. Nobody needs a device of their own to be here.
import { useState } from 'preact/hooks';
import { invitationPath } from '../auth';
import { printURL } from '../ui/ink';
import { Sheet } from '../ui/sheet';

export function Bienvenida({ onAdd }: { onAdd: () => void }) {
  return (
    <section class="side setup" aria-labelledby="hola-title">
      <img class="setup-print" src={printURL()} alt="" />
      <h1 id="hola-title">
        Ya estás <i>dentro</i>
      </h1>
      <button class="action big" onClick={onAdd}>
        Añadir un aparato
      </button>
      <p class="or">o</p>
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
        else setError('Ese código no es válido. Son 12 letras y números.');
      }}
    >
      <label class="ink-field">
        <span>Código de invitación</span>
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
        <small>Para usar el aparato de otra persona. También vale el enlace.</small>
      </label>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <button class="plain big" type="submit">
        Usar código
      </button>
    </form>
  );
}

export function CodeSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Usar una invitación" onClose={onClose}>
      <CodeForm />
    </Sheet>
  );
}
