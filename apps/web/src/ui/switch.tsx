import { useState } from 'preact/hooks';

/** It turns at once, and goes back when that did not work. */
export function Switch({ label, on, onTurn }: { label: string; on: boolean; onTurn: (on: boolean) => Promise<void> }) {
  /** Where it was just moved to, until the server has answered. */
  const [moved, setMoved] = useState<boolean | null>(null);
  const now = moved ?? on;
  return (
    <button
      role="switch"
      class="switch"
      aria-checked={now}
      aria-label={label}
      disabled={moved !== null}
      onClick={() => (setMoved(!on), void onTurn(!on).finally(() => setMoved(null)))}
    />
  );
}

/** The same to look at, for what is only sent with the rest of a form. */
export const Toggle = ({ label, on, onTurn }: { label?: string; on: boolean; onTurn: (on: boolean) => void }) => (
  <input type="checkbox" role="switch" class="switch" aria-label={label} checked={on} onChange={(e) => onTurn(e.currentTarget.checked)} />
);
