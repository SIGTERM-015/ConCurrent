import { longestMs, type DeviceKeyCreated, type DeviceKeyShot } from '@concurrent/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { allowedModes, defaultMode, type ApiClient, type Device, type Mode } from '../api/client';
import { explain } from '../api/errors';
import { modeLabel, secondsText } from '../ui/format';
import { Icon } from '../ui/icons';
import { drawInk, PRINT_H, PRINT_W } from '../ui/ink';
import { Slide } from './Control';

/** What the Android app asks for: a key for this widget, and a word that proves the answer is to its question. */
export type WidgetRequest = { widget: string; state: string };

export function widgetRequest(search: string): WidgetRequest | null {
  const query = new URLSearchParams(search);
  const widget = query.get('widget') ?? '', state = query.get('state') ?? '';
  return /^[1-9]\d{0,9}$/.test(widget) && /^[\w-]{16,128}$/.test(state) ? { widget, state } : null;
}

/** The way back into the app, with the key on board. Only our own app can take it. */
export function returnIntent({ widget, state }: WidgetRequest, server: string, device: Pick<Device, 'id' | 'name'>, key: DeviceKeyCreated) {
  const extras = { widget, state, server, device: device.id, name: device.name, key: key.secret, ...(key.shot && { mode: key.shot.mode }) };
  const text = Object.entries(extras).map(([name, value]) => `S.${name}=${encodeURIComponent(value)};`);
  const numbers = key.shot ? `i.intensity=${key.shot.intensity};i.durationMs=${key.shot.durationMs};` : '';
  return `intent://widget#Intent;scheme=concurrent;package=app.concurrent.android;${text.join('')}${numbers}end`;
}

const MIN_MS = 300;
const MAX_MS = 15_000;
const longest = ({ owner, grant }: Device) => (owner ? MAX_MS : Math.min(MAX_MS, Math.floor(longestMs(grant) / 100) * 100));
const modesOf = (device: Device) => (longest(device) < MIN_MS ? [] : allowedModes(device));

/** One page, opened by the Android app: what the button of this widget sends. */
export function Widget({ api, request }: { api: ApiClient; request: WidgetRequest }) {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [device, setDevice] = useState<Device | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [level, setLevel] = useState(20);
  const [ms, setMs] = useState(1000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [back, setBack] = useState('');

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

  const create = async (shot: DeviceKeyShot | null) => {
    setBusy(true);
    setError('');
    try {
      const name = shot ? `Widget · ${modeLabel[shot.mode]} ${shot.intensity} % · ${secondsText(shot.durationMs)}` : 'Widget · Parar';
      const href = returnIntent(request, location.origin, device!, await api.createKey(device!.id, { name, shot }));
      setBack(href);
      location.href = href;
    } catch (e) {
      setError(explain(e));
    }
    setBusy(false);
  };

  if (back)
    return (
      <main id="main" class="widget">
        <h1>
          Ya está <i>puesto</i>
        </h1>
        <a class="action big link" href={back}>
          Volver a la pantalla de inicio
        </a>
      </main>
    );
  const modes = device ? modesOf(device) : [];
  return (
    <main id="main" class={'widget' + (mode === 'shock' ? ' electro' : '')}>
      <h1>
        ¿Qué manda <i>el botón?</i>
      </h1>
      {device && devices!.length > 1 ? (
        <label class="device">
          <Icon name="band" class="small" />
          <span class="visually-hidden">Aparato</span>
          <select value={device.id} onChange={(e) => pick(devices!.find((d) => d.id === e.currentTarget.value)!)}>
            {devices!.map((d) => (
              <option value={d.id} key={d.id}>
                {d.owner || !d.ownerName ? d.name : `${d.name} de ${d.ownerName}`}
              </option>
            ))}
          </select>
          <Icon name="chevron" class="small" />
        </label>
      ) : (
        <p class="sub">{device ? device.name : devices ? 'Todavía no tienes ningún aparato. Añádelo en ConCurrent y vuelve a poner el widget.' : error ? '' : 'Buscando tus aparatos…'}</p>
      )}
      {device && mode && (
        <>
          <div class="modes" role="group" aria-label="Modo">
            {modes.map((m) => (
              <button key={m} aria-pressed={mode === m} class={'mode-pill' + (m === 'shock' ? ' mode-electro' : '') + (mode === m ? ' active' : '')} onClick={() => setMode(m)}>
                {modeLabel[m]}
              </button>
            ))}
          </div>
          <div class="field">
            <Gauge level={level} mode={mode} />
            <div class="dial left" style={{ '--from': 0, '--to': (level - 1) / Math.max(1, device.cap - 1) }}>
              <b>{level} %</b>
              <span>
                <Slide label="Intensidad" text={`${level} %`} value={level} max={device.cap} onInput={setLevel} />
              </span>
              <small>Nivel</small>
            </div>
            <div class="dial right" style={{ '--from': 0, '--to': (ms - MIN_MS) / Math.max(1, longest(device) - MIN_MS) }}>
              <b>{secondsText(ms)}</b>
              <span>
                <Slide label="Duración" text={secondsText(ms)} value={ms} min={MIN_MS} max={longest(device)} step={100} onInput={setMs} />
              </span>
              <small>Dura</small>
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
          Reintentar
        </button>
      )}
      {device && mode && (
        <button class="action big" disabled={busy} onClick={() => create({ mode, intensity: level, durationMs: ms })}>
          Poner en el widget
        </button>
      )}
      {device && (
        <button class="quiet" disabled={busy} onClick={() => create(null)}>
          Solo el botón de parar
        </button>
      )}
    </main>
  );
}

/** The print, inked as far as the button will go. */
function Gauge({ level, mode }: { level: number; mode: Mode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    drawInk(canvas.current!.getContext('2d')!, { x: 0.5, y: 0.57, level: level / 100, press: 1, ripples: [], mode, time: null });
  }, [level, mode]);
  return <canvas ref={canvas} aria-hidden="true" width={PRINT_W} height={PRINT_H} />;
}
