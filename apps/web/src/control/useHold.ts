import { useEffect, useRef } from 'preact/hooks';
import type { ControlSession, Grip } from './session';

/**
 * Press and hold on an element, with a finger or with Space and Enter. The session decides who holds, so
 * whatever ends the hold elsewhere leaves nothing behind here.
 */
export function useHold(session: ControlSession, begin: (grip: Grip) => boolean = (grip) => session.press(grip)) {
  const mine = useRef<Grip | null>(null);
  const lift = () => {
    if (mine.current !== null) session.release(mine.current);
  };
  useEffect(() => lift, [session]);
  const press = (grip: Grip) => {
    if (!begin(grip)) return false;
    mine.current = grip;
    return true;
  };
  return {
    /** True when this finger now holds. */
    pointerDown(e: PointerEvent & { currentTarget: HTMLElement }) {
      if (e.button !== 0 || !press(e.pointerId)) return false;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        return true;
      } catch {
        // The finger is already gone, so no pointerup will come.
        session.release(e.pointerId);
        return false;
      }
    },
    keyDown(e: KeyboardEvent) {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      if (!e.repeat) press(e.key);
    },
    /** Every way of letting go. */
    ends: {
      onPointerUp: (e: PointerEvent) => session.release(e.pointerId),
      onPointerCancel: (e: PointerEvent) => session.release(e.pointerId),
      onLostPointerCapture: (e: PointerEvent) => session.release(e.pointerId),
      onKeyUp: (e: KeyboardEvent) => session.release(e.key),
      onBlur: lift,
      onContextMenu: (e: Event) => e.preventDefault(),
    },
  };
}
