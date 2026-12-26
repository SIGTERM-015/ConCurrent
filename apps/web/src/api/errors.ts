// What went wrong, in Spanish. The Worker sends stable codes, and the provider's reason in `detail`.
import { ZodError } from 'zod';
import { ApiError } from './client';

const CODES: Record<string, string> = {
  unauthorized: 'Tu sesión ha terminado. Vuelve a entrar.',
  busy: 'Otra persona lo está usando ahora mismo.',
  release_required: 'Se ha parado. Levanta el dedo y vuelve a tocar.',
  interrupted: 'El servidor se ha reiniciado y ha parado. Vuelve a tocar.',
  heartbeat_lost: 'Se ha perdido el contacto y se ha parado. Vuelve a tocar.',
  cancelled: 'Se ha parado antes de enviarlo.',
  state_unavailable: 'El servidor no ha podido comprobar el estado y ha parado. Vuelve a tocar.',
  duration_too_short: 'Tu límite de tiempo es más corto que un pulso de este aparato.',
  cooldown: 'Hay que esperar un poco entre toque y toque.',
  mode_denied: 'No tienes permiso para este modo.',
  expired: 'Tu permiso ha caducado.',
  paused: 'Está en pausa.',
  outside_schedule: 'Ahora mismo está fuera del horario acordado.',
  view_required: 'No tienes permiso para ver este aparato.',
  device_not_found: 'Este aparato ya no está disponible para ti.',
  invitation_not_found: 'Quien te invitó la ha anulado, o ha caducado. Pide otra.',
  invitation_used: 'Cada enlace sirve para una sola persona. Pide otro.',
  own_invitation: 'Este enlace es para otra persona. Envíaselo.',
  not_found: 'Ya no existe. Recarga la página.',
  invalid_link: 'Ese aparato no encaja con la cuenta elegida.',
  credentials_unavailable: 'No puedo leer los datos guardados de la cuenta. Vuelve a escribirlos.',
  rate_limited: 'Demasiadas peticiones seguidas. Espera un momento.',
  send_failed: 'El aparato no ha recibido la orden.',
  stop_failed: 'No he podido confirmar la parada.',
  stop_unconfirmed: 'No he podido confirmar que el aparato haya parado.',
  provider_error: 'El proveedor ha rechazado la petición.',
};

/** The reasons the drivers give, matched by their text. */
const REASONS: ReadonlyArray<readonly [string, (provider: string) => string]> = [
  ['authentication failed', (p) => (p === 'OpenShock' ? 'OpenShock no reconoce ese token.' : `${p} no reconoce el usuario o la clave.`)],
  ['lacks the permission to use shockers', () => 'Al token de OpenShock le falta el permiso shockers.use.'],
  ['permission denied', (p) => `${p} no te da permiso para usar este aparato.`],
  ['must allow vibration', () => 'El código para compartir de PiShock tiene que permitir la vibración: hace falta para parar.'],
  ['does not allow this mode', (p) => `El código para compartir de ${p} no permite este modo.`],
  ['needs V3 firmware', (p) => `El hub necesita el firmware V3. Actualízalo en ${p}.`],
  ['share is locked', (p) => `El código para compartir está bloqueado en ${p}.`],
  ['intensity is above', (p) => `La intensidad supera el límite puesto en ${p}.`],
  ['duration is above', (p) => `La duración supera el límite puesto en ${p}.`],
  ['is paused', (p) => `Está en pausa en ${p}. Reactívalo allí.`],
  ['shocker not found', (p) => `${p} no encuentra ese aparato.`],
  ['rate limited', (p) => `${p} pide ir más despacio. Espera un momento.`],
  ['server error', (p) => `${p} está fallando ahora mismo.`],
  ['did not answer', (p) => `${p} no responde.`],
  ['unexpected answer', (p) => `${p} ha respondido algo que no entiendo.`],
];

export function explainReason(detail: string): string {
  const provider = /^(PiShock|OpenShock)\b/.exec(detail)?.[1] ?? 'El proveedor';
  const known = REASONS.find(([text]) => detail.includes(text));
  return known ? known[1](provider) : `El proveedor dice: ${detail}`;
}

export function explainCode(code: string, detail?: string): string {
  const text = CODES[code] ?? 'Algo ha fallado en el servidor. Inténtalo otra vez.';
  if (!detail) return text;
  if (code === 'provider_error' || code === 'send_failed') return explainReason(detail);
  return code === 'stop_failed' ? `${text} ${explainReason(detail)}` : text;
}

/** Nothing answered: no network, or no server at the other end. Trying again later can work by itself. */
export const unreachable = (error: unknown) => !(error instanceof ApiError || error instanceof ZodError);

export function explain(error: unknown): string {
  if (error instanceof ApiError) return explainCode(error.code, error.detail);
  if (error instanceof DOMException && error.name === 'AbortError') return CODES.cancelled!;
  if (error instanceof ZodError) return 'El servidor ha respondido algo que no entiendo. Recarga la página.';
  return 'No llego al servidor. Comprueba tu conexión.';
}
