import type { WornChange, DeviceChange } from '@concurrent/core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiError, type ApiClient, type Device } from './api/client';
import { explain } from './api/errors';
import { z } from 'zod';
import type { Auth } from './auth';
import type { Haptic } from './control/gesture';
import { endNotice, noticeUndecided, offlineLink, permission, refuseNotice, renewNotice, startNotice } from './control/notice';
import { canTake, forget, given, leaveOut, needsHomeScreen, renewTaking, take, takingOf, type Taking } from './control/told';
import { markRead, readNews, unread, type News } from './control/news';
import { findUpdate, postpone, postponed, type Update } from './control/update';
import { ControlSession, type ControlState } from './control/session';
import { useNewer } from './control/version';
import { waysFor, waysHref } from './control/ways';
import { Blocked } from './screens/Blocked';
import { cleanUp } from './api/made';
import { band, canUseBand } from './control/heart';
import { Welcome } from './screens/Welcome';
import { Access, Account, Add, Devices, getReady, Integrations, OneBand, OneDevice, OneProgram, Uses } from './screens/later';
import { Shared } from './screens/Shared';
import { Control } from './screens/Control';
import { later, Worn } from './screens/Worn';
import { Entry, Failed, OFFLINE } from './ui/entry';
import { Brand, Icon } from './ui/icons';
import { computer } from './cable/computer';
import { toPair } from './cable/keys';
import { canPair } from './cable/match';
import { useTogether } from './cable/together';
import type { Done } from './screens/Setup';
import { HISTORY, listText, pageLabel, PAUSED, untilTime } from './ui/format';
import { t } from './ui/language';
import { ConfirmSheet } from './ui/sheet';
import { ShellContext, StopFailed, Toast } from './ui/shell';
import { SkyBanner } from './ui/sky';
import { storedJson } from './ui/stored';
import { endSteps, goUp } from './ui/leave';
import { type Back, CONTROL, DEVICES, Heading, hrefTo, placeInHash, TABS, type Page } from './ui/screen';

const HOME = { page: 'Control', at: [] } as const;

const buzz = (p: Haptic) => navigator.vibrate?.(p);

/** Everything about a device that changes what its control may do. The way to it does not. */
const accessKey = ({ online: _, paused: __, pausedUntil: ___, lastUse: ____, ways: _____, shocker: ______, ...rest }: Device) => JSON.stringify(rest);

const choice = storedJson('concurrent-devices', z.array(z.string()), []);

/** The connection to PiShock closes after 30 s without use. */
const WARM_MS = 20_000;

/** Keeps a session linked while the page is in use. `onLeft` gets one that is not in use any more and whose output may go on. */
function attach(session: ControlSession, onState: (state: ControlState) => void, onLeft: (session: ControlSession) => void) {
  const off = session.subscribe(onState);
  session.connect();
  const release = () => session.release();
  const visibility = () => (document.hidden ? session.release() : (session.warm(), session.wake()));
  const wake = () => session.wake();
  // While it is worn, out of view too: a phone or a router drops a connection that says nothing.
  const warm = setInterval(() => (document.hidden && !session.device.worn) || session.warm(), WARM_MS);
  // The network has nothing to do with a hub on a cable.
  const lose = () => window.concurrentHub || session.lose();
  // Every way of leaving, hiding or turning the screen lifts the finger. Another size of the window does not: the bar of the
  // browser, a keyboard or a split screen change it under a finger that stays.
  const leaving = ['blur', 'pagehide', 'hashchange', 'orientationchange'] as const;
  for (const event of leaving) addEventListener(event, release);
  document.addEventListener('visibilitychange', visibility);
  addEventListener('pageshow', wake);
  addEventListener('online', wake);
  addEventListener('offline', lose);
  return () => {
    clearInterval(warm);
    for (const event of leaving) removeEventListener(event, release);
    document.removeEventListener('visibilitychange', visibility);
    removeEventListener('pageshow', wake);
    removeEventListener('online', wake);
    removeEventListener('offline', lose);
    off();
    session.release();
    if (session.settled()) session.close();
    else onLeft(session);
  };
}

/** The ones that somebody left before the device confirmed its stop. Each stays linked until it does, and so does its warning. */
function useLeft(current: readonly ControlSession[]) {
  const [left, setLeft] = useState<readonly ControlSession[]>([]);
  const [, redraw] = useState({});
  const drop = (session: ControlSession) => {
    session.close();
    setLeft((all) => all.filter((one) => one !== session));
  };
  const gone = useRef(false);
  const keep = (session: ControlSession) => {
    if (gone.current) return session.close();
    setLeft((all) => [...all, session]);
    session.subscribe(() => (session.settled() || session.state.link === 'ended' ? drop(session) : redraw({})));
  };
  // One that is in use again says it itself.
  const ids = current.map(({ device }) => device.id);
  useEffect(() => {
    for (const session of left) if (ids.includes(session.device.id)) drop(session);
  }, [left, ids.join()]);
  const latest = useRef(left);
  latest.current = left;
  useEffect(() => () => ((gone.current = true), latest.current.forEach((session) => session.close())), []);
  return { left, keep };
}

/** `joined` is the device of an invitation that was just accepted: the first thing to show. */
export function App({ api, auth, joined }: { api: ApiClient; auth: Auth; joined?: string }) {
  const [asked, setAsked] = useState<{ page: Page; at: readonly string[] }>(() => placeInHash() ?? HOME);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  /** The devices in use. The first leads and the screens are about it, the others go along with the print. */
  const [chosen, setChosen] = useState<string[]>(choice.read);
  const [userId, setUserId] = useState<string | null>(null);
  /** The vibration this person wants before the shocks of everyone else, on their devices without one of its own. */
  const [general, setGeneral] = useState<number | null>(null);
  const [live, setLive] = useState<ControlState | null>(null);
  const [sheet, setSheet] = useState<'delete' | 'worn' | 'blocked' | null>(null);
  const [message, setMessage] = useState('');
  const [releases, setReleases] = useState<News | null>(null);
  useEffect(() => void (api.kind !== 'offline' && readNews().then(setReleases)), []);
  const [update, setUpdate] = useState<Update | null>(null);
  const [hidden, setHidden] = useState(false);
  const [stale, setStale] = useState(false);
  /** Whether this person takes notifications here. */
  const [taking, setTaking] = useState<Taking>(null);
  const [allowed, setAllowed] = useState(permission);
  useEffect(() => {
    let status: PermissionStatus | undefined;
    const look = () => setAllowed(permission());
    void navigator.permissions?.query({ name: 'notifications' }).then((found) => (status = found).addEventListener('change', look), console.error);
    return () => status?.removeEventListener('change', look);
  }, []);
  /** What this phone keeps of the notification is not state. */
  const [, noticeChanged] = useState({});
  useEffect(() => void findUpdate().then(setUpdate, console.error), []);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const toast = (text: string) => {
    setMessage(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setMessage(''), 2600);
  };

  /** Reads begun, and the newest one shown. A slow answer must not undo a newer one. */
  const reads = useRef({ begun: 0, shown: 0 });
  const load = async (select?: string) => {
    const turn = ++reads.current.begun;
    try {
      const [me, list] = await Promise.all([api.me(), api.devices()]);
      const old = turn < reads.current.shown;
      if (!old) reads.current.shown = turn;
      setLoadError(null);
      setUserId(me.actor.kind === 'member' ? me.actor.id : null);
      if (!old) setGeneral(me.warn);
      if (!old) setDevices(list);
      setChosen((ids) => {
        const here = old ? ids : ids.filter((id) => list.some((d) => d.id === id));
        if (select && !here.includes(select) && list.some((d) => d.id === select)) return [select];
        return here.length ? here : list.slice(0, 1).map((d) => d.id);
      });
      return true;
    } catch (error) {
      if (turn < reads.current.shown) return false;
      // A bad moment on the network must not take the control away. Lost access must.
      if (devices === null || (error instanceof ApiError && error.status === 401)) setLoadError(error);
      return false;
    }
  };
  const reload = useRef(load);
  reload.current = load;
  useEffect(() => void load(joined), [api]);
  // A locked phone may miss that something changed, or hear it and have no network to read it.
  useEffect(() => {
    const look = () => document.hidden || void reload.current();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);

  const choose = (ids: string[]) => {
    setChosen(ids);
    choice.write(ids);
  };

  const [device = null, ...along] = chosen.flatMap((id) => devices?.find((d) => d.id === id) ?? []);
  const key = device && accessKey(device);
  const session = useMemo(
    () => (device ? new ControlSession(api, device, buzz, () => void reload.current()) : null),
    [api, key],
  );
  const others = useMemo(
    () => along.map((d) => new ControlSession(api, d, () => {}, () => void reload.current())),
    [api, along.map(accessKey).join()],
  );
  const [, redraw] = useState(0);
  const { left, keep } = useLeft(session ? [session, ...others] : []);
  useEffect(() => (session ? attach(session, setLive, keep) : setLive(null)), [session]);
  // Only for as long as they are the same ones: whoever leads may change under them.
  useEffect(() => {
    const ends = others.map((other) => attach(other, () => redraw((n) => n + 1), keep));
    return () => {
      for (const end of ends) end();
    };
  }, [others]);
  useEffect(() => session?.lead(others), [session, others]);
  const there = (devices ?? []).filter((d) => d.online).map((d) => d.id);
  useEffect(() => {
    for (const s of [session, ...others]) if (s && there.includes(s.device.id)) s.forget();
  }, [there.join()]);
  useEffect(() => {
    for (const s of [session, ...others]) if (s) s.ways = devices?.find((d) => d.id === s.device.id)?.ways ?? s.ways;
  }, [devices, session, others]);
  // The hub on the USB of this computer, for as long as the page is open.
  useEffect(() => void (userId && api.kind === 'http' && computer.start(api, userId)), [api, userId]);
  // Its devices were read before it was there, and maybe nobody was listening when the server said that it came.
  useEffect(() => {
    let was = computer.at;
    return computer.subscribe(() => {
      const came = computer.at === 'on' && was !== 'on';
      was = computer.at;
      if (came) void reload.current();
    });
  }, []);
  /** The one whose stop needs a word, if any. */
  const unstopped = [...others, ...left].find(({ state }) => state.stop !== 'idle' || state.stopUnconfirmed);
  const troubled = live && (live.stop !== 'idle' || live.stopUnconfirmed) ? session : (unstopped ?? session);

  /** Asked each time: a stop that is confirmed may change nothing on the screen, and then nobody draws it again. */
  const isRunning = () => [session, ...others, ...left].some((s) => s && (!s.settled() || s.state.busy));
  // What is typed is on the screens under a page, or says itself that it stays.
  const newer = useNewer(() => api.kind === 'http' && !asked.at.length && !sheet && !isRunning() && computer.canRest() && band.state.link === 'off');
  // The devices go first.
  const busy = useRef((): boolean => true);
  busy.current = () => !devices || isRunning();
  useEffect(() => getReady(asked.page, api.kind === 'offline', () => busy.current()), []);

  // What a sheet covers cannot be touched, and that is where whatever goes on by itself is stopped.
  useEffect(() => void (sheet && session?.release()), [sheet]);

  useEffect(() => {
    const on = () => {
      setAsked(placeInHash() ?? HOME);
      setSheet(null);
      scrollTo(0, 0);
    };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  // A pause that ends by itself: read again then, and once more if this clock runs ahead of the server's.
  useEffect(() => {
    const ends = (devices ?? []).flatMap((d) => (d.pausedUntil ? [Date.parse(d.pausedUntil)] : []));
    if (!ends.length) return;
    const timer = setTimeout(() => void reload.current(), Math.min(3_600_000, Math.max(1000, Math.min(...ends) - Date.now() + 200)));
    return () => clearTimeout(timer);
  }, [devices]);

  const go = (p: Page, ...at: string[]) => {
    location.hash = p === 'Control' && !at.length ? '' : hrefTo(p.toLowerCase(), ...at);
    scrollTo(0, 0);
  };
  /** What the owner changes in one tap: whether it is worn, and the pause. */
  const change = async (d: Device, what: DeviceChange) => {
    try {
      const next = await api.updateDevice(d.id, what);
      setDevices((list) => list && list.map((x) => (x.id === next.id ? next : x)));
      if ('paused' in what) toast(what.paused ? t('Todos en pausa', 'Everyone paused') : t('Todos reanudados', 'Everyone resumed'));
      if ('warn' in what || 'ownWarn' in what) toast(t('Guardado', 'Saved'));
    } catch (error) {
      toast(explain(error));
    }
  };
  const changeGeneral = async (warn: number | null) => {
    try {
      setGeneral((await api.updateMe({ warn })).warn);
      toast(t('Guardado', 'Saved'));
    } catch (error) {
      return toast(explain(error));
    }
    // The devices that follow it.
    await load();
  };
  const notice = async (d: Device, on: boolean) => {
    try {
      if (!on) await endNotice(api, d);
      else if (!(await startNotice(api, d))) setSheet('blocked');
    } catch (error) {
      toast(explain(error));
    }
    noticeChanged({});
  };
  const putOn = async (d: Device) => {
    await change(d, { worn: true });
    // The first time is when it makes sense to offer it. The phone asks.
    if (noticeUndecided(d)) await notice(d, true);
  };
  /** Several at once, all or none. The sheet stays until it is done. */
  const wear = async (spaceId: string, what: WornChange) => {
    try {
      const next = await api.wear(spaceId, what);
      setDevices((list) => list && list.map((x) => next.find((d) => d.id === x.id) ?? x));
      setSheet(null);
      toast(t('Guardado', 'Saved'));
      for (const d of next) if (what.on?.includes(d.id) && noticeUndecided(d)) await notice(d, true);
    } catch (error) {
      toast(explain(error));
    }
  };
  useEffect(() => {
    if (!userId) return;
    setTaking(takingOf(userId));
    void renewTaking(api, userId).catch(console.error);
  }, [api, userId, allowed]);
  /** The answer is for one device and everywhere. The permission is of this browser. */
  const answer = async (d: Device, on: boolean) => {
    if (!userId) return;
    try {
      const takes = on && (await take(api, userId));
      if (on && !takes) setSheet('blocked');
      // Who said yes on another browser keeps it there.
      if (takes || !on || d.takes === null) await api.answerTold(d.id, takes);
      if (takes) toast(t('Avisos activados', 'Notifications on'));
    } catch (error) {
      toast(explain(error));
    }
    setTaking(takingOf(userId));
    await load();
  };
  /** Somebody wants to tell this person something, or they said yes and this browser has not. */
  const teller = (devices ?? []).find((d) => d.told && (d.takes === null || (d.takes && taking === null)));
  const asks = teller && (canTake() || needsHomeScreen());
  const refuse = async (d: Device) => {
    if (d.takes === null) return answer(d, false);
    if (userId) await leaveOut(api, userId).catch((error) => toast(explain(error)));
    setTaking('off');
  };
  const theirs = (devices ?? []).filter((d) => !d.owner);
  const owned = (devices ?? []).filter((d) => d.owner).map((d) => d.id).join();
  useEffect(() => {
    for (const d of devices ?? []) if (d.owner) void renewNotice(api, d).then(() => noticeChanged({}), console.error);
  }, [owned, allowed]);

  const own = useMemo(() => (devices ?? []).filter((d) => d.owner), [devices]);
  const mine = device?.owner ? device : own[0];
  const offline = api.kind === 'offline';
  // Offline there is only the control. Only the owner manages people, others see who shared with them, and a guest has no account to connect anything with.
  const tabs = TABS.filter((p) => (offline ? p === 'Control' : p === 'Access' ? own.length > 0 || (auth.kind !== 'guest' && theirs.length > 0) : p === 'Devices' ? auth.kind !== 'guest' : true));
  const { page, at } = asked.page === 'Account' || tabs.includes(asked.page) ? asked : HOME;
  /** Where the account opened from. */
  const under = useRef<Back>(CONTROL);
  if (page !== 'Account') under.current = page === 'Control' ? CONTROL : { to: hrefTo(page.toLowerCase()), label: pageLabel[page] };
  /** Who used the device in use. It is for its owner, and the server has it. */
  const history = page === 'Control' && at[0] === 'history' && !offline && !!device?.owner;
  const title = history ? HISTORY : pageLabel[page];
  // Before the screens under it, which say their own.
  useLayoutEffect(() => void (document.title = `${title} · ConCurrent`), [title]);
  const sharedWithMe = theirs.length > 0 && <Shared devices={theirs} here={taking === 'on'} onTake={answer} />;
  /** The address that programs and keys had when they were of one device. */
  const advanced = page === 'Devices' && at[1] === 'advanced' && tabs.includes('Access');
  useEffect(() => void (advanced && location.replace(hrefTo('access', at[2] === 'key' ? 'key' : 'integrations'))), [advanced]);
  /** One of this person, whose screens are open. */
  const opened = page === 'Devices' && own.find((d) => d.id === at[0]);
  const opensBand = page === 'Devices' && at[0] === 'band' && band.known.find(({ key }) => key === at[1]);
  const adding = page === 'Devices' && at[0] === 'add';
  /** In the middle of some steps nothing else asks for anything. */
  const steps = adding || (opened && (at[2] === 'add' || at[2] === 'network'));
  // A band may be all that there is.
  const firstTime = auth.kind !== 'guest' && !offline && devices?.length === 0 && !(page === 'Devices' && (adding || band.known.length > 0));
  // To whoever begins now nothing is new.
  useEffect(() => void (firstTime && releases && markRead(releases)), [firstTime, releases]);
  const isNews = auth.kind === 'clerk' && !!devices?.length && !(page === 'Account' && at[0] === 'news') && unread(releases ?? []);
  useEffect(() => void (canUseBand() && !offline && band.resume()), []);
  // What the steps made and never connected, when the page that did it is gone.
  useEffect(() => {
    if (!userId || api.kind !== 'http' || steps) return;
    void cleanUp(api, userId).then((gone) => gone && reload.current(), console.error);
  }, [api, userId, !!steps]);
  useTogether(api, userId ? devices : null, (names) => (toast(`USB · ${listText(names)}`), void reload.current()));
  /** The steps are over. They stay up until what they made is really here, and repeating the last one is harmless. */
  const reread = async (select?: string) => {
    if (!(await load(select))) throw new TypeError('offline');
  };
  /** The next device whose shocker still has to learn its number, if any. Each is offered once. */
  const nextToPair = async () => {
    const waiting = toPair.read();
    if (!waiting.length) return null;
    const there = await api.devices();
    const next = waiting.find((id) => there.some((d) => d.id === id && d.owner && canPair(d)));
    toPair.write(next ? waiting.filter((id) => id !== next) : []);
    return next ? hrefTo('devices', next, 'connection', 'pair') : null;
  };
  /** From a set-up, and not from the connections of the device. */
  const settingUp = useRef(false);
  const pairNext = async (go: (to: string) => void) => {
    const to = await nextToPair().catch(() => null);
    settingUp.current = to !== null;
    if (to) go(to);
    return to !== null;
  };
  // The Android app opens this page again after its set-up.
  useEffect(() => void (auth.kind === 'clerk' && void pairNext((to) => (location.hash = to))), []);
  const added: Done = async (ids, made, here) => {
    const [one, ...more] = ids;
    const single = one !== undefined && !more.length;
    await reread(single && made && here() ? one : undefined);
    // Whoever went somewhere else meanwhile stays there.
    if (!here() || (await pairNext((to) => endSteps(hrefTo('devices', 'add'), to)))) return;
    endSteps(hrefTo('devices', 'add'), !single ? hrefTo('devices') : made ? '#/' : hrefTo('devices', one));
  };
  /** The hub is on the cable of this phone, and the server is out of reach. */
  const wayOffline = live?.link === 'lost' ? offlineLink() : null;
  const guestOver = auth.kind === 'guest' && loadError instanceof ApiError && loadError.status === 401;

  return (
    <ShellContext.Provider value={{ live: troubled === session ? session && live : troubled!.state, about: others.length || troubled !== session ? troubled?.device.name : undefined, stop: () => void troubled?.stop(), toast, message }}>
      <a class="skip" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById('main')?.focus())}>
        {t('Ir al contenido', 'Skip to content')}
      </a>
      <header class="top">
        <SkyBanner onFound={() => toast(t('Has encontrado la aurora. Elige cielo en Tu cuenta.', 'You found the aurora. Choose your sky in Your account.'))} />
        <Brand />
        {device && !loadError && (
          <nav class="nav" aria-label={t('Pantallas', 'Screens')}>
            {tabs.map((p) => (
              <button key={p} aria-current={p === page ? 'page' : undefined} onClick={() => go(p)}>
                <Icon name={p} />
                <span>{pageLabel[p]}</span>
              </button>
            ))}
          </nav>
        )}
        <div class="top-end">
          <button class="account" aria-label={offline ? t('Ajustes', 'Settings') : isNews ? t('Tu cuenta, hay novedades', 'Your account, with news') : pageLabel.Account} aria-current={page === 'Account' ? 'page' : undefined} onClick={() => go('Account')}>
            <Icon name="account" />
            {isNews && <i class="dot" />}
          </button>
        </div>
      </header>
      <StopFailed />
      {offline ? (
        <aside class="strip offline-mode">
          <i class="dot" />
          {OFFLINE}
        </aside>
      ) : api.kind === 'demo' && !(device?.owner && device.paused && device.worn) ? (
        <p class="strip">
          <b>Demo.</b> {t('No hay ningún aparato conectado.', 'No device is connected.')}
        </p>
      ) : !device || steps || loadError ? null : wayOffline ? (
        <aside class="strip">
          <a href={wayOffline}>{OFFLINE}</a>
        </aside>
      ) : device.owner && device.paused && device.worn ? (
        <aside class="strip" aria-label={t('Pausa', 'Pause')}>
          <span>
            {device.pausedUntil ? (
              <b>{t(`En pausa hasta ${untilTime(device.pausedUntil)}`, `Paused until ${untilTime(device.pausedUntil)}`)}</b>
            ) : (
              <b>{PAUSED}</b>
            )}
          </span>
          <span class="strip-actions">
            {device.pausedUntil && <button onClick={() => void change(device, later(device))}>+10 min</button>}
            <button onClick={() => void change(device, { paused: false })}>{t('Reanudar', 'Resume')}</button>
          </span>
        </aside>
      ) : asks ? (
        <aside class="strip" aria-label={t('Avisos', 'Notifications')}>
          <span>
            <b>{t(`${teller.ownerName ?? 'Quien te invitó'} quiere avisarte cuando se lo ponga.`, `${teller.ownerName ?? 'Whoever invited you'} wants to tell you when they put it on.`)}</b>
            {!canTake() && ' ' + t('Añade ConCurrent a tu pantalla de inicio.', 'Add ConCurrent to your home screen.')}
          </span>
          <span class="strip-actions">
            {canTake() && <button onClick={() => void answer(teller, true)}>{t('Activar', 'Turn on')}</button>}
            <button onClick={() => void refuse(teller)}>{t('No', 'No')}</button>
          </span>
        </aside>
      ) : update && !hidden && !postponed(update) ? (
        <aside class="strip" aria-label={t('Actualización', 'Update')}>
          <b>{t('Hay una versión nueva.', 'There is a new version.')}</b>
          <span class="strip-actions">
            <a href={update.url}>{t('Descargar', 'Download')}</a>
            <button onClick={() => (postpone(update), setHidden(true))}>{t('Luego', 'Later')}</button>
          </span>
        </aside>
      ) : newer && !stale && !live?.holding ? (
        <aside class="strip" aria-label={t('Actualización', 'Update')}>
          <b>{t('Hay una versión nueva.', 'There is a new version.')}</b>
          <span class="strip-actions">
            <button onClick={() => location.reload()}>{t('Actualizar', 'Update')}</button>
            <button onClick={() => setStale(true)}>{t('Luego', 'Later')}</button>
          </span>
        </aside>
      ) : device.owner && device.worn && device.linked && noticeUndecided(device) ? (
        <aside class="strip" aria-label={t('Notificación', 'Notification')}>
          <b>{t('Ten una notificación mientras lo llevas puesto.', 'Keep a notification while you wear it.')}</b>
          <span class="strip-actions">
            <button onClick={() => void notice(device, true)}>{t('Activar', 'Turn on')}</button>
            <button onClick={() => (refuseNotice(device), noticeChanged({}))}>{t('No', 'No')}</button>
          </span>
        </aside>
      ) : (
        live?.simulated && (
          <p class="strip">
            <span>
              <b>{t('Simulador.', 'Simulator.')}</b> {t(`${device.name} no está conectado.`, `${device.name} is not connected.`)}
            </span>
            {device.owner && <button onClick={() => (location.hash = waysHref(['devices', device.id, 'connection', 'add'], waysFor(api, device.kind, device)))}>{t('Conectar', 'Connect')}</button>}
          </p>
        )
      )}
      <main id="main" tabIndex={-1}>
        {page === 'Account' ? (
          // Before anything that may go wrong: whoever cannot load their devices can still sign out.
          <Account
            auth={auth}
            at={at}
            back={under.current}
            name={mine?.ownerName ?? undefined}
            update={update}
            releases={releases}
            isNews={isNews}
            onRename={
              mine && userId
                ? async (name) => {
                    await api.renameMember(mine.spaceId, userId, name);
                    await load();
                  }
                : null
            }
            onLeave={async () => {
              session?.release();
              // Whoever signs in here next must not read what is for this person, nor have their hub. Without a network, leaving goes first.
              const ends = [userId && given(userId) && forget(api), computer.signOut()].map((one) => Promise.resolve(one).catch(console.error));
              await Promise.race([Promise.all(ends), new Promise((done) => setTimeout(done, 3000))]);
            }}
            // Clerk asks in a window of its own, which an open sheet would cover.
            onDelete={() => void auth.confirm!().then((yes) => yes && setSheet('delete'), (error) => toast(explain(error)))}
          />
        ) : guestOver ? (
          <Entry
            title={t('Invitación terminada', 'Invitation over')}
            text={t('Pide un enlace nuevo a quien te invitó.', 'Ask whoever invited you for a new link.')}
          />
        ) : loadError ? (
          <Failed title={t('Tus aparatos no han cargado', 'Your devices did not load')} error={loadError} retry={() => load()} />
        ) : !devices ? (
          <Entry title={t('Cargando', 'Loading')} text="" />
        ) : firstTime ? (
          <Welcome />
        ) : adding && userId ? (
          <Add api={api} userId={userId} at={at.slice(1)} back={DEVICES} onDone={added} onBand={() => (toast(t('Hecho', 'Done')), endSteps(hrefTo('devices', 'add'), hrefTo('devices')))} />
        ) : opensBand ? (
          <OneBand key={opensBand.key} of={opensBand.key} name={opensBand.name} back={DEVICES} onGone={() => goUp(hrefTo('devices'))} />
        ) : page === 'Devices' && !device ? (
          <Devices devices={own} general={general} onWarn={(warn) => void changeGeneral(warn)} />
        ) : !device || !session || !live ? (
          <Entry title={t('Sin aparatos', 'No devices')} text={offline ? '' : t('Esta invitación ya no tiene ningún aparato.', 'This invitation no longer has any device.')} retry={() => void load()} />
        ) : history ? (
          <Uses key={device.id} api={api} device={device} />
        ) : page === 'Control' ? (
          <Control
            session={session}
            state={live}
            online={device.online}
            devices={devices}
            others={others}
            onChoose={choose}
            onCheck={() => void load()}
            offline={offline}
            onWorn={() => setSheet('worn')}
            onPutOn={() => putOn(device)}
          />
        ) : page === 'Access' && at[0] === 'program' && userId ? (
          <OneProgram key={at[1]} api={api} devices={devices} at={at.slice(1)} />
        ) : page === 'Access' && (!own.length || !userId) ? (
          <section class="side people" aria-labelledby="access-title">
            <Heading id="access-title" title={pageLabel.Access} />
            {sharedWithMe}
            <Integrations api={api} devices={devices} asked={at[0] === 'integrations'} />
          </section>
        ) : page === 'Access' && userId ? (
          <Access api={api} userId={userId} devices={own} all={devices} at={at} shared={sharedWithMe} onChange={() => load()} />
        ) : opened && userId ? (
          <OneDevice
            key={opened.id}
            api={api}
            userId={userId}
            device={opened}
            at={at.slice(1)}
            general={general}
            onWarn={(what) => void change(opened, what)}
            onChange={() => load()}
            onDone={async (_ids, _made, here) => {
              await reread();
              const up = ['devices', opened.id, 'connection'];
              if (!here() || (await pairNext((to) => endSteps(hrefTo(...up, 'add'), to)))) return;
              endSteps(hrefTo(...up, 'add'), hrefTo(...up));
            }}
            devices={own}
            onPaired={async () => {
              const fromSetUp = settingUp.current;
              if (fromSetUp && (await pairNext((to) => location.replace(to)))) return;
              if (fromSetUp) location.replace('#/');
              else goUp(hrefTo('devices', opened.id, 'connection'));
            }}
          />
        ) : (
          <Devices devices={own} general={general} onWarn={(warn) => void changeGeneral(warn)} />
        )}
      </main>
      {sheet === 'worn' && device?.owner && (
        <Worn
          device={device}
          mine={(devices ?? []).filter((d) => d.owner && d.spaceId === device.spaceId)}
          onChange={(what) => void change(device, what)}
          onPutOn={() => void putOn(device)}
          onWear={(what) => wear(device.spaceId, what)}
          onNotice={(on) => void notice(device, on)}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'blocked' && <Blocked onClose={() => setSheet(null)} />}
      {sheet === 'delete' && (
        <ConfirmSheet
          title={t('Eliminar la cuenta', 'Delete account')}
          text={
            owned
              ? t('Se borran tus aparatos y todo lo tuyo. Quien hayas invitado pierde el acceso.', 'Your devices and everything of yours are deleted. Everyone you invited loses access.')
              : t('Se borra todo lo tuyo y pierdes el acceso a lo que te han compartido.', 'Everything of yours is deleted, and you lose access to what others shared with you.')
          }
          action={t('Eliminar', 'Delete')}
          run={async (force) => {
            await api.deleteMe(force);
            await auth.deleteAccount!();
          }}
          onDone={() => location.assign('/')}
          onClose={() => setSheet(null)}
        />
      )}
      <Toast />
    </ShellContext.Provider>
  );
}
