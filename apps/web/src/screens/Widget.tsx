import { longestMs, type DeviceKeyCreated, type DeviceKeyShot, type DeviceKeyView } from '@concurrent/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { allowedModes, defaultMode, type ApiClient, type Device, type Mode } from '../api/client';
import { explain } from '../api/errors';
import { modeLabel, percent, secondsText, theirs } from '../ui/format';
import { Icon } from '../ui/icons';
import { drawInk, PRINT_H, PRINT_W } from '../ui/ink';
import { language, t } from '../ui/language';
import { onTheme } from '../ui/theme';
import { Slide } from './Control';

/** What the Android app asks for: a key for this widget, and a word that proves the answer is to its question. */
export type WidgetRequest = { widget: string; state: string; nightly: boolean };

export function widgetRequest(search: string): WidgetRequest | null {
  const query = new URLSearchParams(search);
  const widget = query.get('widget') ?? '', state = query.get('state') ?? '';
  return /^[1-9]\d{0,9}$/.test(widget) && /^[\w-]{16,128}$/.test(state) ? { widget, state, nightly: query.get('app') === 'nightly' } : null;
}

/** The way back into the app, with the key on board. Only our own app can take it. */
export function returnIntent({ widget, state, nightly }: WidgetRequest, server: string, device: Pick<Device, 'id' | 'name'>, key: DeviceKeyCreated, start: number) {
  const extras = { widget, state, server, device: device.id, name: device.name, key: key.secret, language, ...(key.shot && { mode: key.shot.mode, modes: [key.shot.mode, ...(key.shot.otherModes ?? [])].join() }) };
  const text = Object.entries(extras).map(([name, value]) => `S.${name}=${encodeURIComponent(value)};`);
  const numbers = key.shot ? `i.intensity=${start};i.max=${key.shot.intensity};i.durationMs=${key.shot.durationMs};` : '';
  return `intent://widget#Intent;scheme=concurrent;package=app.concurrent.android${nightly ? '.nightly' : ''};${text.join('')}${numbers}end`;
}

const MIN_MS = 300;
const MAX_MS = 15_000;
const longest = ({ owner, grant }: Device) => (owner ? MAX_MS : Math.min(MAX_MS, Math.floor(longestMs(grant) / 100) * 100));
const modesOf = (device: Device) => (longest(device) < MIN_MS ? [] : allowedModes(device));

/**
 * What a button outside the page sends. The Android app opens it with a request and takes the key back. Without one
 * it ends in an address, for a shortcut on an iPhone.
 */
export function Widget({ api, request }: { api: ApiClient; request: WidgetRequest | null }) {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [device, setDevice] = useState<Device | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [level, setLevel] = useState(20);
  const [ms, setMs] = useState(1000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [back, setBack] = useState('');
  const [address, setAddress] = useState('');

  const pick = (next: Device) => {
    const modes = modesOf(next);
    setDevice(next);
    setMode((m) => (m && modes.includes(m) ? m : (defaultMode(next) ?? modes[0] ?? null)));
    setLevel((v) => Math.min(v, next.cap));
    setMs((v) => Math.min(v, longest(next)));
  };
  const load = async () => {
    setError('');
    try {
      const list = await api.devices();
      setDevices(list);
      if (list[0]) pick(list[0]);
    } catch (e) {
      setError(explain(e));
    }
  };
  useEffect(() => void load(), [api]);

  /** On a widget the mode and the level can be changed later, so its key goes up to what this person may send. */
  const widgetShot = (shot: DeviceKeyShot): DeviceKeyShot => ({ ...shot, intensity: device!.cap, otherModes: modesOf(device!).filter((m) => m !== shot.mode) });
  const create = async (shot: DeviceKeyShot | null) => {
    setBusy(true);
    setError('');
    try {
      const what = request ? `${t('hasta', 'up to')} ${percent(device!.cap)}` : shot ? `${modeLabel[shot.mode]} ${percent(shot.intensity)} · ${secondsText(shot.durationMs)}` : t('Parar', 'Stop');
      const key = await api.createKey(device!.id, { name: `${request ? 'Widget' : 'iPhone'} · ${what}`, shot: request && shot ? widgetShot(shot) : shot });
      if (request) {
        const href = returnIntent(request, location.origin, device!, key, level);
        setBack(href);
        location.href = href;
      } else setAddress(`${location.origin}/b/${key.secret}`);
    } catch (e) {
      setError(explain(e));
    }
    setBusy(false);
  };

  if (back)
    return (
      <main id="main" class="widget">
        <h1>{t('Widget listo', 'Widget ready')}</h1>
        <a class="action big link" href={back}>
          {t('Volver a la pantalla de inicio', 'Back to the home screen')}
        </a>
      </main>
    );
  if (address) return <Shortcut address={address} />;
  const modes = device ? modesOf(device) : [];
  return (
    <main id="main" class={'widget' + (mode === 'shock' ? ' electro' : '')}>
      <h1>
        {request ? t(<>Tu <i>widget</i></>, <>Your <i>widget</i></>) : t(<>Botón para <i>el iPhone</i></>, <>iPhone <i>button</i></>)}
      </h1>
      {device && devices!.length > 1 ? (
        <label class="device">
          <Icon name="Aparatos" class="small" />
          <span class="visually-hidden">{t('Aparato', 'Device')}</span>
          <select value={device.id} onChange={(e) => pick(devices!.find((d) => d.id === e.currentTarget.value)!)}>
            {devices!.map((d) => (
              <option value={d.id} key={d.id}>
                {d.owner || !d.ownerName ? d.name : theirs(d.name, d.ownerName)}
              </option>
            ))}
          </select>
          <Icon name="chevron" class="small" />
        </label>
      ) : (
        <p class="sub">{device ? device.name : devices ? t('No tienes ningún aparato. Añade uno en ConCurrent y vuelve aquí.', 'You have no devices. Add one in ConCurrent and come back.') : error ? '' : t('Cargando…', 'Loading…')}</p>
      )}
      {device && mode && (
        <>
          <div class="modes" role="group" aria-label={t('Modo', 'Mode')}>
            {modes.map((m) => (
              <button key={m} aria-pressed={mode === m} class={'mode-pill' + (m === 'shock' ? ' mode-electro' : '') + (mode === m ? ' active' : '')} onClick={() => setMode(m)}>
                {modeLabel[m]}
              </button>
            ))}
          </div>
          <div class="field">
            <Gauge level={level} mode={mode} />
            <div class="dial left" style={{ '--from': 0, '--to': (level - 1) / Math.max(1, device.cap - 1) }}>
              <b>{percent(level)}</b>
              <span>
                <Slide label={t('Intensidad', 'Intensity')} text={percent(level)} value={level} max={device.cap} onInput={setLevel} />
              </span>
              <small>{t('Nivel', 'Level')}</small>
            </div>
            <div class="dial right" style={{ '--from': 0, '--to': (ms - MIN_MS) / Math.max(1, longest(device) - MIN_MS) }}>
              <b>{secondsText(ms)}</b>
              <span>
                <Slide label={t('Duración', 'Duration')} text={secondsText(ms)} value={ms} min={MIN_MS} max={longest(device)} step={100} onInput={setMs} />
              </span>
              <small>{t('Dura', 'Lasts')}</small>
            </div>
          </div>
        </>
      )}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      {error && !devices && (
        <button class="action big" onClick={load}>
          {t('Reintentar', 'Try again')}
        </button>
      )}
      {device && mode && (
        <button class="action big" disabled={busy} onClick={() => create({ mode, intensity: level, durationMs: ms })}>
          {request ? t('Guardar widget', 'Save widget') : t('Crear botón', 'Create button')}
        </button>
      )}
      {device && request && (
        <p class="sub">{mode ? t('El modo y el nivel se pueden cambiar en el widget.', 'You can change the mode and the level on the widget.') : t('No tienes permiso para enviar nada a este aparato.', 'You are not allowed to send anything to this device.')}</p>
      )}
      {device && !request && (
        <button class="quiet" disabled={busy} onClick={() => create(null)}>
          {t('Crear un botón de parar', 'Create a stop button')}
        </button>
      )}
      {device && !request && <Buttons key={device.id} api={api} device={device} />}
    </main>
  );
}

/** The address of a new button, and how to turn it into one. */
function Shortcut({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copy = () => navigator.clipboard.writeText(address).then(() => setCopied(true), () => field.current!.select());
  return (
    <main id="main" class="widget">
      <h1>
        {t(<>Ponlo en <i>tu iPhone</i></>, <>Put it on <i>your iPhone</i></>)}
      </h1>
      <input ref={field} class="ink-input" readOnly value={address} aria-label={t('Dirección del botón', 'Button address')} onFocus={(e) => e.currentTarget.select()} />
      <button class="action big" onClick={copy}>
        {copied ? t('Copiada', 'Copied') : t('Copiar la dirección', 'Copy the address')}
      </button>
      <ol class="steps">
        <li>{t('Abre la app Atajos y crea un atajo nuevo.', 'Open the Shortcuts app and create a new shortcut.')}</li>
        <li>{t('Añade la acción «Obtener contenido de URL» y pega la dirección.', 'Add the “Get Contents of URL” action and paste the address.')}</li>
        <li>{t('Toca «Mostrar más» y cambia GET por POST.', 'Tap “Show More” and change GET to POST.')}</li>
        <li>{t('En los detalles del atajo, toca «Añadir a pantalla de inicio».', 'In the shortcut details, tap “Add to Home Screen”.')}</li>
      </ol>
      <p class="sub">
        {t(
          'También funciona desde el widget de Atajos, el botón de acción, el Apple Watch y Siri. Quien tenga la dirección puede usarlo. Cópiala ahora, no se vuelve a mostrar.',
          'It also works from the Shortcuts widget, the Action button, Apple Watch and Siri. Anyone with the address can use it. Copy it now, it is not shown again.',
        )}
      </p>
      <a class="quiet" href="/">
        {t('Volver a ConCurrent', 'Back to ConCurrent')}
      </a>
    </main>
  );
}

/** The buttons a device already has, widgets included, to take them back. */
function Buttons({ api, device }: { api: ApiClient; device: Device }) {
  const [keys, setKeys] = useState<DeviceKeyView[]>([]);
  const [error, setError] = useState('');
  const load = () => api.keys(device.id).then(setKeys, (e) => setError(explain(e)));
  useEffect(() => void load(), []);
  const revoke = (key: DeviceKeyView) => api.revokeKey(device.id, key.id).then(load, (e) => setError(explain(e)));
  if (!keys.length && !error) return null;
  return (
    <details class="buttons">
      <summary>{t('Botones y widgets creados', 'Buttons and widgets you made')}</summary>
      {keys.map((key) => (
        <div class="formrow" key={key.id}>
          <span>{key.name}</span>
          <button class="quiet" aria-label={`${t('Quitar', 'Remove')} ${key.name}`} onClick={() => void revoke(key)}>
            {t('Quitar', 'Remove')}
          </button>
        </div>
      ))}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}

/** The print, inked as far as the button will go. */
function Gauge({ level, mode }: { level: number; mode: Mode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const paint = () =>
      drawInk(canvas.current!.getContext('2d')!, { x: 0.5, y: 0.57, level: level / 100, press: 1, ripples: [], mode, time: null });
    paint();
    return onTheme(paint);
  }, [level, mode]);
  return <canvas ref={canvas} aria-hidden="true" width={PRINT_W} height={PRINT_H} />;
}
