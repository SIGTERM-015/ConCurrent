// The Android app opens this with a hub on its cable. Each shocker of it is one of the owner's devices, and from then on
// that device is only reached through this phone, which takes back a key for each.
import { useEffect, useRef, useState } from 'preact/hooks';
import { cableKey, type ApiClient, type Device } from '../api/client';
import { explain } from '../api/errors';
import { Entry, Failed } from '../App';
import { appIntent } from '../control/notice';
import { Brand } from '../ui/icons';
import { language, t } from '../ui/language';
import { theme } from '../ui/theme';

/** `state` is a word that proves the answer is to the question of the app. */
export type CableRequest = { state: string; hub: string; shockers: number[]; phone: string; nightly: boolean };

export function cableRequest(search: string): CableRequest | null {
  const query = new URLSearchParams(search);
  const state = query.get('cable') ?? '', shockers = query.get('shockers') ?? '', hub = query.get('hub') ?? '';
  if (!/^[\w-]{16,128}$/.test(state) || !/^\d{1,10}(,\d{1,10})*$/.test(shockers)) return null;
  return {
    state,
    hub: /^(Next|Lite)$/.test(hub) ? hub : 'Hub',
    shockers: [...new Set(shockers.split(',').map(Number))],
    phone: query.get('phone')?.trim().slice(0, 128) || t('Móvil', 'Phone'),
    nightly: query.get('app') === 'nightly',
  };
}

export type CableKey = { device: string; shocker: number; key: string };
/** The way back into the app, with the keys on board. Only our own app can take it. */
export const cableIntent = ({ state, nightly }: CableRequest, server: string, keys: CableKey[]) =>
  appIntent('cable', nightly, { state, server, language, theme: theme(), keys: JSON.stringify(keys) });

/** The device of each shocker. */
type Pairs = Record<number, string>;

export function Cable({ api, request }: { api: ApiClient; request: CableRequest }) {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [pairs, setPairs] = useState<Pairs>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [back, setBack] = useState('');
  /** The devices of a set-up that is not finished, and the cable key each one had before. */
  const begun = useRef(new Map<string, string | undefined>());

  const load = async () => {
    try {
      const mine = (await api.devices()).filter((d) => d.owner && d.kind === 'pishock');
      setPairs(Object.fromEntries(request.shockers.flatMap((id) => mine.filter((d) => d.shocker === id).slice(0, 1).map((d) => [id, d.id]))));
      setDevices(mine);
      setFailed(null);
    } catch (e) {
      setFailed(e);
    }
  };
  useEffect(() => void ((document.title = 'Cable · ConCurrent'), load()), []);

  /** A device with a key that no phone has could not be used at all. The server may have made one that never got here. */
  const undo = async () => {
    for (const [device, before] of begun.current) {
      const key = await cableKey(api, device);
      if (key && key.id !== before) await api.revokeKey(device, key.id);
      begun.current.delete(device);
    }
  };
  const connect = async () => {
    setBusy(true);
    setError('');
    let name = '';
    try {
      await undo();
      const keys: CableKey[] = [];
      for (const shocker of request.shockers) {
        const device = devices!.find((d) => d.id === pairs[shocker]);
        if (!device) continue;
        ({ name } = device);
        begun.current.set(device.id, (await cableKey(api, device.id))?.id);
        const { secret } = await api.createKey(device.id, { name: request.phone, cable: { shocker } });
        keys.push({ device: device.id, shocker, key: secret });
      }
      const href = cableIntent(request, location.origin, keys);
      setBack(href);
      location.href = href;
    } catch (e) {
      setError(name ? `${name}: ${explain(e)}` : explain(e));
      // What cannot be taken back now is taken back before the next try.
      await undo().catch(console.error);
    }
    setBusy(false);
  };
  /** Each device is one shocker, so choosing it here takes it from the other. */
  const pair = (shocker: number, device: string) => setPairs({ ...Object.fromEntries(Object.entries(pairs).filter(([, id]) => id !== device)), [shocker]: device });

  if (failed || !devices?.length)
    return (
      <main id="main">
        {failed ? (
          <Failed title={t('Tus aparatos no han cargado', 'Your devices did not load')} error={failed} retry={load} />
        ) : devices ? (
          <Entry title={t('No tienes ningún PiShock', 'You have no PiShock')} text="" home />
        ) : (
          <Entry title={t('Cargando', 'Loading')} text="" />
        )}
      </main>
    );
  // The browser may ask before it opens an app, and stay here meanwhile.
  if (back)
    return (
      <main id="main" class="side consent">
        <Brand />
        <h1>{t('Cable listo', 'Cable ready')}</h1>
        <a class="action big link" href={back}>
          {t('Volver a la app', 'Back to the app')}
        </a>
      </main>
    );
  return (
    <main id="main" class="side consent">
      <Brand />
      <h1>PiShock {request.hub}</h1>
      <form onSubmit={(e) => (e.preventDefault(), void connect())}>
        {request.shockers.map((shocker) => (
          <label class="formrow" key={shocker}>
            <span>Shocker {shocker}</span>
            <select value={pairs[shocker] ?? ''} disabled={busy} onChange={(e) => pair(shocker, e.currentTarget.value)}>
              <option value="">{t('Ninguno', 'None')}</option>
              {devices.map((d) => (
                <option value={d.id} key={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        ))}
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        <button class="action big" type="submit" disabled={busy || !Object.values(pairs).some(Boolean)}>
          {t('Activar el modo cable', 'Turn cable mode on')}
        </button>
      </form>
    </main>
  );
}
