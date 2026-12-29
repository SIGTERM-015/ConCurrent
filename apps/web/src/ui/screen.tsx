// The screens under a page: each has an address of its own, `#/devices/<id>/connection`, and says where it hangs from.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { pageLabel } from './format';
import { Icon } from './icons';

/** The address of a screen. Its first part is the page. */
export const hrefTo = (...at: string[]) => `#/${at.map(encodeURIComponent).join('/')}`;

export const TABS = ['Control', 'Access', 'Devices'] as const;
/** The account opens from the header, on any of the others. */
const PAGES = [...TABS, 'Account'] as const;
export type Page = (typeof PAGES)[number];

/** Somebody may have typed it. */
function decoded(part: string) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}
/**
 * Pages live in the hash so a static host never needs to know them, and /g/<code> keeps its path. What comes after the page
 * is for the screens under it, as in `#/devices/<id>/connection`.
 */
export function placeInHash(): { page: Page; at: string[] } | undefined {
  const [name = '', ...at] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decoded);
  const page = PAGES.find((p) => p.toLowerCase() === name.toLowerCase());
  return page && { page, at };
}

const start = globalThis.location?.hash;
/** Somebody went from one screen to another. When the page loads, the browser says where the focus is. */
let moved = false;
/**
 * The heading of a screen. It gives the page its title, and takes the focus when that went away with the screen before, so that
 * whoever uses a keyboard or a screen reader is where the screen begins.
 */
export function Heading({ id, title, class: cls, children = title }: { id: string; title: string; class?: string; children?: ComponentChildren }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const { hash } = location;
  useEffect(() => {
    document.title = `${title} · ConCurrent`;
    moved ||= hash !== start;
    if (moved && document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  }, [title, hash]);
  return (
    <h1 id={id} class={cls} tabIndex={-1} ref={ref}>
      {children}
    </h1>
  );
}

/** A screen, by its address and its name. */
export type Back = { to: string; label: string };

export const CONTROL: Back = { to: '#/', label: pageLabel.Control };
export const ACCESS: Back = { to: hrefTo('access'), label: pageLabel.Access };
export const DEVICES: Back = { to: hrefTo('devices'), label: pageLabel.Devices };

/** `back` is the screen that this one opened from. */
export function Under({ back, title, edit, class: cls, children }: { back: Back; title: string; /** Where the title itself is changed. */ edit?: Back; class?: string; children: ComponentChildren }) {
  return (
    <section class={'side under' + (cls ? ` ${cls}` : '')} aria-labelledby="under-title">
      <a class="back" href={back.to}>
        <span aria-hidden="true">←</span> {back.label}
      </a>
      {edit ? (
        <div class="titled">
          <Heading id="under-title" title={title} />
          <a class="edit" href={edit.to} aria-label={edit.label}>
            <Icon name="pencil" />
          </a>
        </div>
      ) : (
        <Heading id="under-title" title={title} />
      )}
      {children}
    </section>
  );
}
