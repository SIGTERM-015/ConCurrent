// The page that the Android app opens over the web app, to give the hub on the cable of the phone its networks and its server.
import { useEffect, useState } from 'preact/hooks';
import { explain } from '../api/errors';
import { PhoneCable, type ConcurrentCable } from '../cable/phone';
import { joins, keptBy, networksOf, tellHub, type Network } from '../cable/wifi';
import { BRIDGE } from '../ui/format';
import { t } from '../ui/language';
import { Failure, Loading } from '../ui/notice';
import { Under } from '../ui/screen';
import { AT } from './ConnectHub';
import { IS_PISHOCK, Networks } from './Networks';

const BACK = '#/back';
export function HubInApp({ cable }: { cable: ConcurrentCable }) {
  const [phone] = useState(() => new PhoneCable(cable));
  const [, redraw] = useState({});
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => phone.subscribe(() => redraw({})), []);
  useEffect(() => addEventListener('hashchange', () => location.hash === BACK && phone.leave()), []);
  const { hub, job, plugged, silent } = phone;
  // It goes away and comes back in the middle of it.
  const here = joining || hub.info?.firmware === 'openshock';
  const connect = async (networks: Network[]) => {
    setJoining(true);
    setError('');
    try {
      await tellHub(hub, await keptBy(hub), networks, job!);
      phone.saved();
      await joins(hub, networks);
      phone.leave();
    } catch (e) {
      setError(explain(e));
      setJoining(false);
    }
  };
  return (
    <main id="main">
      <Under class="setup" back={{ to: BACK, label: t('Volver', 'Back') }} title={BRIDGE}>
        {hub.info?.firmware === 'pishock' ? (
          <Failure text={IS_PISHOCK} />
        ) : (
          !here && (
            <>
              <Loading text={!job ? undefined : plugged ? AT.looking : AT.out} />
              <Failure text={error || (silent && t('El hub no responde.', 'The hub is not answering.'))} />
            </>
          )
        )}
        <Networks here={here} read={() => networksOf(hub)} joining={joining} error={error} onConnect={(networks) => void connect(networks)} />
      </Under>
    </main>
  );
}
