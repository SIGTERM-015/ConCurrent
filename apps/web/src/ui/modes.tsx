// The three modes as symbols: the one that is chosen, which opens the others, and what somebody may use.
import { useEffect, useRef, useState } from 'preact/hooks';
import { MODES, type Grant } from '@concurrent/core';
import type { Mode } from '../api/client';
import { modeLabel, percent } from './format';
import { Icon } from './icons';
import { t } from './language';

const look = (mode: Mode | null) => (mode === 'shock' ? ' hot' : '');

/**
 * The mode in use, which looks the same while something is sent. A tap unfolds the others under it, with their names. While they
 * are open a touch anywhere else only closes them, so it never reaches the print.
 */
export function ModePick({ modes, mode, disabled, onPick }: { modes: readonly Mode[]; mode: Mode | null; disabled: boolean; onPick: (mode: Mode) => void }) {
  const [open, setOpen] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const shown = open && !disabled;
  useEffect(() => void (disabled && setOpen(false)), [disabled]);
  useEffect(() => void (shown && first.current?.focus({ preventScroll: true })), [shown]);
  const close = () => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };
  const others = modes.filter((one) => one !== mode);
  const name = mode ? modeLabel[mode] : t('Ninguno', 'None');
  if (!others.length)
    return (
      <span class={'mode only' + look(mode)} role="img" aria-label={`${t('Modo', 'Mode')}: ${name}`}>
        {mode && <Icon name={mode} />}
      </span>
    );
  return (
    <div
      class={'mode-pick' + (shown ? ' open' : '')}
      onFocusOut={(e) => {
        // The keyboard went on to something else.
        if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (!shown || e.key !== 'Escape') return;
        e.preventDefault();
        close();
      }}
    >
      {shown && <div class="veil" onClick={close} />}
      <div class="stack">
        <button ref={button} class={'mode' + look(mode)} aria-label={`${t('Modo', 'Mode')}: ${name}`} aria-expanded={shown} disabled={disabled} onClick={() => (shown ? close() : setOpen(true))}>
          {mode ? <Icon name={mode} /> : <i />}
          {shown && <span aria-hidden="true">{name}</span>}
        </button>
        {shown &&
          others.map((one, i) => (
            <button key={one} ref={i === 0 ? first : undefined} class={'mode' + look(one)} onClick={() => (onPick(one), close())}>
              <Icon name={one} />
              <span>{modeLabel[one]}</span>
            </button>
          ))}
      </div>
    </div>
  );
}

/** What somebody may use and how far, each symbol always in its own place so that a list reads as columns. `says` is the same in words. */
export function May({ grants, says }: { grants: readonly Grant[]; says: string }) {
  const some = grants.filter((grant) => MODES.some((mode) => grant[mode]) && grant.maxIntensity > 0);
  const levels = some.map((grant) => grant.maxIntensity);
  const [low, high] = [Math.min(...levels), Math.max(...levels)];
  return (
    <>
      <span class="visually-hidden">{says}</span>
      {some.length > 0 && (
        <span class="may" aria-hidden="true">
          {MODES.map((mode) => (
            <i key={mode} class={mode}>
              {some.some((grant) => grant[mode]) && <Icon name={mode} />}
            </i>
          ))}
          <b>{percent(low === high ? high : `${low}–${high}`)}</b>
        </span>
      )}
    </>
  );
}
