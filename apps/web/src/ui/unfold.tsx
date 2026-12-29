// What unfolds over the rest, with the look of the menu of the modes: a list, how often it vibrates, a month.
import type { ComponentChildren, HTMLAttributes, RefObject } from 'preact';
import { useId, useLayoutEffect, useRef } from 'preact/hooks';
import { Icon } from './icons';
import { StopFailed } from './shell';

type Box = { left: number; top: number; right: number; bottom: number };
/** From what opened it, and to the edge of the screen. */
const GAP = 6, EDGE = 12;

/**
 * Where it goes: under what opened it, or over it when only there it fits, or else on the side with more room, where it is cut to
 * that room and moves inside. `whole` is one that is not to be cut, so when it fits on neither side it goes over what opened it.
 */
export function place(from: Box, { width, height }: { width: number; height: number }, view: Box, whole = false) {
  const under = view.bottom - EDGE - from.bottom - GAP, over = from.top - GAP - view.top - EDGE;
  const down = height <= under || under >= over;
  const room = down ? under : over;
  const covers = whole && height > room;
  const tall = Math.min(height, covers ? view.bottom - view.top - 2 * EDGE : room);
  const edge = Math.max(0, Math.min(EDGE, (view.right - view.left - width) / 2));
  const left = (from.left + from.right) / 2 > (view.left + view.right) / 2 ? from.right - width : from.left;
  const top = down ? from.bottom + GAP : from.top - GAP - tall;
  return {
    left: Math.round(Math.max(view.left + edge, Math.min(left, view.right - edge - width))),
    top: Math.round(covers ? Math.max(view.top + EDGE, Math.min(top, view.bottom - EDGE - tall)) : top),
    height: Math.floor(tall),
  };
}

/** What is in sight: less than the window while the keyboard of a phone is there. Somebody who made it bigger moves over all of it. */
function inSight(): Box {
  const { clientWidth: right, clientHeight } = document.documentElement;
  const seen = visualViewport && visualViewport.scale <= 1 ? visualViewport : { offsetTop: 0, height: clientHeight };
  return { left: 0, top: seen.offsetTop, right, bottom: seen.offsetTop + seen.height };
}

/** Moves the inside of a list as little as it takes to have one of its parts in sight. */
export function bring(box: HTMLElement, one: HTMLElement) {
  const [from, to] = [box.getBoundingClientRect(), one.getBoundingClientRect()];
  box.scrollTop += Math.min(0, to.top - from.top) + Math.max(0, to.bottom - from.bottom);
}

/** `escape` gives up what was being changed. With `left` the focus is already somewhere else. */
export type Closed = 'away' | 'escape' | 'left';
type Props = Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
  /** What opened it. */
  from: RefObject<HTMLElement | null>;
  whole?: boolean;
  /** The part that has the choices, which is the one that moves inside. */
  inner?: RefObject<HTMLDivElement | null>;
  onClose: (how: Closed) => void;
  children: ComponentChildren;
};
/**
 * It is there while it is open, over sheets too. A touch anywhere else only closes it, except on the notice of a stop that was not
 * confirmed, which it carries as a sheet does. The rest of `Props` is for the part that has the choices.
 */
export function Unfold({ from, whole = false, inner, onClose, children, ...rest }: Props) {
  const layer = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** It closes once, although the focus also leaves it when it does. */
  const over = useRef(false);
  const close = (how: Closed) => {
    if (over.current) return;
    over.current = true;
    onClose(how);
  };
  /** Where it goes on, up or down, it fades. */
  const fade = ({ style, scrollTop, scrollHeight, clientHeight }: HTMLElement) => {
    style.setProperty('--up', scrollTop > 1 ? '26px' : '0px');
    style.setProperty('--down', scrollHeight - clientHeight - scrollTop > 1 ? '26px' : '0px');
  };
  useLayoutEffect(() => {
    // Without popovers it is only over the page, or over the sheet that it is in.
    layer.current!.showPopover?.();
    const sit = () => {
      const { style } = panel.current!;
      const box = panel.current!.firstElementChild as HTMLElement;
      const { scrollTop } = box;
      const opener = from.current!.getBoundingClientRect();
      style.minWidth = `${opener.width}px`;
      style.maxHeight = '';
      const { left, top, height } = place(opener, panel.current!.getBoundingClientRect(), inSight(), whole);
      style.left = `${left}px`;
      style.top = `${top}px`;
      style.maxHeight = `${height}px`;
      box.scrollTop = scrollTop;
      // The keyboard of a phone may have left less room for what is being written.
      if (box.contains(document.activeElement)) bring(box, document.activeElement as HTMLElement);
      fade(box);
    };
    const moved = (e: Event) => !(e.target instanceof Node && layer.current!.contains(e.target)) && sit();
    sit();
    addEventListener('resize', sit);
    addEventListener('scroll', moved, true);
    visualViewport?.addEventListener('resize', sit);
    visualViewport?.addEventListener('scroll', sit);
    return () => {
      over.current = true;
      // The keyboard goes on where it was, unless it already went on to something else.
      if (layer.current?.contains(document.activeElement)) from.current?.focus({ preventScroll: true });
      removeEventListener('resize', sit);
      removeEventListener('scroll', moved, true);
      visualViewport?.removeEventListener('resize', sit);
      visualViewport?.removeEventListener('scroll', sit);
    };
  }, []);
  return (
    <div
      ref={layer}
      popover="auto"
      class="unfold"
      // The way back of a phone closes it by itself.
      onToggle={(e) => e.newState === 'closed' && close('away')}
      onFocusOut={(e) => {
        if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) close('left');
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        // Not for the sheet that it may be in.
        e.preventDefault();
        e.stopPropagation();
        close('escape');
      }}
    >
      <div class="veil" onMouseDown={(e) => e.preventDefault()} onClick={() => close('away')} />
      <div class="unfolded" ref={panel}>
        <div {...rest} ref={inner} onScroll={(e) => fade(e.currentTarget)}>
          {children}
        </div>
      </div>
      <StopFailed />
    </div>
  );
}

/** What says the value and opens something else than a list of them. `labelledby` is its name, and it says the value after it. */
export function Opener({ button, labelledby, text, open, disabled = false, onOpen }: { button: RefObject<HTMLButtonElement | null>; labelledby: string; text: string; open: boolean; disabled?: boolean; onOpen: () => void }) {
  const id = useId();
  return (
    <button ref={button} type="button" class="picked" id={id} aria-haspopup="dialog" aria-expanded={open} aria-labelledby={`${labelledby} ${id}`} disabled={disabled} onClick={onOpen}>
      <span>{text}</span>
      <Icon name="chevron" class="small" />
    </button>
  );
}
