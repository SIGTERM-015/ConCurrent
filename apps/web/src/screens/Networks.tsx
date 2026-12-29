// The Wi-Fi networks of the hub that is on a cable, of a computer or of a phone. What is typed is only here, until the hub has it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { explain } from '../api/errors';
import { withNetwork, type Network } from '../cable/wifi';
import { Field } from '../ui/field';
import { t } from '../ui/language';
import { Failure, Loading, Problem } from '../ui/notice';
import { Row } from '../ui/row';

export const CONNECT = t('Conectar', 'Connect');
export const CONNECTING = t('Conectando…', 'Connecting…');
export const PLUG_IN = t('Conecta el hub a este móvil', 'Plug the hub into this phone');
export const IS_PISHOCK = t('Este hub tiene el firmware de PiShock.', 'This hub has PiShock firmware.');

type Props = {
  /** The hub is there. What was typed stays while it is not. */
  here: boolean;
  /** The ones that the hub has. */
  read: () => Promise<Network[]>;
  joining: boolean;
  error: string;
  action?: string;
  onConnect: (networks: Network[]) => void;
};
export function Networks({ here, read, joining, error, action = CONNECT, onConnect }: Props) {
  const [networks, setNetworks] = useState<Network[] | null>(null);
  const [failed, setFailed] = useState('');
  const [adding, setAdding] = useState(false);
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const name = useRef<HTMLInputElement>(null);
  const load = async () => {
    setFailed('');
    await read().then(setNetworks, (e) => setFailed(explain(e)));
  };
  useEffect(() => void (here && !networks && load()), [here]);
  useEffect(() => void (adding && name.current?.focus()), [adding]);
  if (!here) return null;
  if (!networks) return failed ? <Problem text={failed} run={() => void load()} /> : <Loading />;

  const typing = adding || !networks.length;
  const all = ssid ? withNetwork(networks, { ssid, password }) : networks;
  const another = () => {
    setNetworks(all);
    setSsid('');
    setPassword('');
    setAdding(true);
    name.current?.focus();
  };
  return (
    <form
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        onConnect(all);
      }}
    >
      {networks.length > 0 && (
        <div class="rows">
          {networks.map((one) => (
            <Row
              key={one.ssid}
              title={one.ssid}
              control={
                <button type="button" class="quiet" disabled={joining} onClick={() => setNetworks(networks.filter((other) => other !== one))} aria-label={t(`Quitar ${one.ssid}`, `Remove ${one.ssid}`)}>
                  {t('Quitar', 'Remove')}
                </button>
              }
            />
          ))}
        </div>
      )}
      {typing && (
        <>
          <Field label={t('Red Wi-Fi', 'Wi-Fi network')} ref={name} required={!networks.length} maxLength={32} autoCapitalize="none" spellcheck={false} disabled={joining} value={ssid} onInput={setSsid} />
          <Field label={t('Contraseña', 'Password')} secret maxLength={64} autoComplete="new-password" disabled={joining} value={password} onInput={setPassword} />
        </>
      )}
      <Failure text={error} />
      <button class="action big" type="submit" disabled={joining}>
        {joining ? CONNECTING : action}
      </button>
      <div class="actions">
        <button type="button" class="plain" disabled={joining || (typing && !ssid)} onClick={another}>
          {t('Añadir otra red', 'Add another network')}
        </button>
      </div>
    </form>
  );
}
