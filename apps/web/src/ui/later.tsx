// A screen whose code is not in what the page loads first. It comes when somebody opens it, or before that, while nothing happens.
import type { ComponentType } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';
import { computer } from '../cable/computer';
import { reload, replaced } from '../control/version';
import { Entry, Failed } from './entry';
import { t } from './language';
import { useHere } from './leave';

export type Later<P> = ComponentType<P> & { /** Brings it, once. */ load(): Promise<void> };
/** Before this, a screen that is on its way says nothing. */
const SLOW_MS = 1000;
const AGAIN_MS = 5000;

export function later<P extends object>(bring: () => Promise<ComponentType<P>>): Later<P> {
  let screen: ComponentType<P> | null = null;
  const load = async () => {
    screen ??= await bring();
  };
  function Screen(props: P) {
    const [, redraw] = useState({});
    const [error, setError] = useState<unknown>(null);
    const [slow, setSlow] = useState(false);
    const here = useHere();
    const show = async () => {
      try {
        await load();
        redraw({});
      } catch (e) {
        const isOld = await replaced();
        // Whoever went back meanwhile may have a finger on the print.
        if (!here.current) return;
        if (!isOld) return setError(e);
        // The server has another version by now, and not this file. The new one comes as soon as it cuts nothing that the hub of this computer does.
        if (!(computer.canRest() && reload())) setTimeout(() => here.current && void show(), AGAIN_MS);
      }
    };
    // Before anything else can happen: it may come at any moment, and later nobody would draw it.
    useLayoutEffect(() => {
      if (screen) return;
      void show();
      const timer = setTimeout(() => setSlow(true), SLOW_MS);
      return () => clearTimeout(timer);
    }, []);
    if (screen) {
      const Loaded = screen;
      return <Loaded {...props} />;
    }
    if (error) return <Failed title={t('No ha cargado', 'It did not load')} error={error} retry={show} />;
    return slow ? <Entry title={t('Cargando', 'Loading')} text="" /> : null;
  }
  return Object.assign(Screen, { load });
}
