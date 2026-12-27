import type { ComponentChildren } from 'preact';
import type { ApiClient, Device } from '../api/client';
import { t } from '../ui/language';
import { Botones } from './Botones';
import { Integraciones } from './Integraciones';

type Props = { api: ApiClient; device: Device; whose?: (userId: string) => string | undefined; inert?: boolean; children?: ComponentChildren };

/** What uses the device and is not a person. Few need it, so it stays closed, and with nothing inside it does not show. */
export function Avanzado({ api, device, whose, inert, children }: Props) {
  return (
    <details class="advanced" inert={inert}>
      <summary>{t('Avanzado', 'Advanced')}</summary>
      <Integraciones key={device.id} api={api} device={device} />
      <Botones key={`keys/${device.id}`} api={api} device={device} whose={whose} />
      {children}
    </details>
  );
}
