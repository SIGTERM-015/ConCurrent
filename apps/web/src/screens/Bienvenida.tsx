// What someone finds before they have anything to control. Nobody needs a device of their own to be here.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { invitationPath } from '../auth';
import { printURL } from '../ui/ink';
import { Sheet } from '../ui/sheet';

export function Bienvenida({ onSetup }: { onSetup: () => void }) {
  return (
    <section class="side setup" aria-labelledby="hola-title">
      <img class="setup-print" src={printURL()} alt="" />
      <h1 id="hola-title">
        ¿Por dónde <i>empiezas</i>?
      </h1>
      <details class="choice">
        <summary>
          <Choice title="Me han invitado" note="Controlas el aparato de otra persona. No necesitas tener uno." />
        </summary>
        <PasteLink>
          ¿No tienes enlace? Pídeselo a quien lleva el aparato. Lo crea en «Gente», con «Invitar».
        </PasteLink>
      </details>
      <button class="row" onClick={onSetup}>
        <Choice title="Tengo un aparato" note="PiShock u OpenShock. Lo conectas y decides quién más lo usa." />
        <span class="arrow" aria-hidden="true">
          ↗
        </span>
      </button>
      <a class="row" href="/?demo">
        <Choice title="Solo quiero probar" note="Una demostración que no llega a ningún aparato." />
        <span class="arrow" aria-hidden="true">
          ↗
        </span>
      </a>
    </section>
  );
}

function Choice({ title, note }: { title: string; note: string }) {
  return (
    <span class="text">
      <strong>{title}</strong>
      <small>{note}</small>
    </span>
  );
}

/** For whoever got the link somewhere that does not open it here, such as another app or browser. */
function PasteLink({ children }: { children?: ComponentChildren }) {
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const path = invitationPath(link, location.origin);
        if (path) location.assign(path);
        else setError('Eso no es un enlace de invitación de esta web.');
      }}
    >
      <label class="ink-field">
        <span>Enlace de invitación</span>
        <input
          class="ink-input"
          required
          autoComplete="off"
          autoCapitalize="none"
          spellcheck={false}
          placeholder="Pégalo aquí"
          value={link}
          onInput={(e) => (setLink(e.currentTarget.value), setError(''))}
        />
        {children && <small>{children}</small>}
      </label>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <button class="action big" type="submit">
        Entrar
      </button>
    </form>
  );
}

export function PasteLinkSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Me han invitado" onClose={onClose}>
      <PasteLink />
    </Sheet>
  );
}
