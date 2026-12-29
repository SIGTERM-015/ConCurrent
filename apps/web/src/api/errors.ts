// What went wrong, in words. The Worker sends stable codes, and the provider's reason in `detail`.
import { ZodError } from 'zod';
import { t } from '../ui/language';
import { ApiError } from './client';

const CODES: Record<string, string> = {
  unauthorized: t('Tu sesión ha terminado. Vuelve a entrar.', 'Your session ended. Sign in again.'),
  busy: t('Lo está usando otra persona.', 'Someone else is using it.'),
  release_required: t('Se ha parado. Levanta el dedo y toca otra vez.', 'It stopped. Lift your finger and touch again.'),
  interrupted: t('El servidor se ha reiniciado y se ha parado. Toca otra vez.', 'The server restarted and it stopped. Touch again.'),
  heartbeat_lost: t('Se ha cortado la conexión y se ha parado. Toca otra vez.', 'The connection dropped and it stopped. Touch again.'),
  cancelled: t('Se ha parado antes de enviarlo.', 'It was stopped before it was sent.'),
  state_unavailable: t('El servidor no ha podido comprobar el estado y se ha parado. Toca otra vez.', 'The server could not check the state and it stopped. Touch again.'),
  duration_too_short: t('Tu límite de tiempo es más corto que el mínimo de este aparato.', 'Your time limit is shorter than the minimum of this device.'),
  cooldown: t('Espera un poco antes del siguiente.', 'Wait a little before the next one.'),
  mode_denied: t('No tienes permiso para este modo.', 'You are not allowed to use this mode.'),
  intensity_exceeded: t('Tu límite de intensidad es más bajo.', 'Your intensity limit is lower.'),
  duration_exceeded: t('Tu límite de tiempo es más corto.', 'Your time limit is shorter.'),
  expired: t('Tu permiso ha caducado.', 'Your permission has expired.'),
  not_worn: t('Nadie lo lleva puesto.', 'Nobody is wearing it.'),
  paused: t('Está en pausa.', 'It is paused.'),
  outside_schedule: t('Ahora estás fuera de tu horario.', 'You are outside your schedule right now.'),
  view_required: t('No tienes permiso para ver este aparato.', 'You are not allowed to see this device.'),
  device_not_found: t('Ya no tienes acceso a este aparato.', 'You no longer have access to this device.'),
  invitation_not_found: t('Ha caducado o la han anulado. Pide otra.', 'It expired or was revoked. Ask for another one.'),
  invitation_used: t('Cada enlace sirve para una persona. Pide otro.', 'Each link works for one person. Ask for another one.'),
  own_invitation: t('Este enlace es para otra persona. Envíaselo.', 'This link is for someone else. Send it to them.'),
  invalid_client: t('ConCurrent no conoce esta integración. Avisa a quien la hizo.', 'ConCurrent does not know this integration. Tell whoever made it.'),
  invalid_redirect_uri: t('La integración quiere volver a una dirección que no ha registrado. Avisa a quien la hizo.', 'The integration wants to go back to an address it did not register. Tell whoever made it.'),
  integration_not_found: t('Esta integración ya no tiene acceso.', 'This integration no longer has access.'),
  not_found: t('Ya no existe. Recarga la página.', 'It no longer exists. Reload the page.'),
  unknown_shocker: t('Su cuenta no dice qué shocker es.', 'Its account does not say which shocker it is.'),
  other_shocker: t('Ese aparato tiene otro shocker.', 'That device has another shocker.'),
  no_cable: t('No tiene USB.', 'It has no USB.'),
  account_linked: t('Todavía tiene una cuenta. Quítala en Conexión.', 'It still has an account. Remove it in Connection.'),
  invalid_server: t('Esa dirección no vale.', 'That address cannot be used.'),
  invalid_link: t('Ese aparato no es de la cuenta elegida.', 'That device does not belong to the chosen account.'),
  credentials_unavailable: t('Los datos guardados de la cuenta no se pueden leer. Escríbelos otra vez.', 'The saved account details cannot be read. Enter them again.'),
  push_failed: t('El servicio de notificaciones del navegador no responde. Inténtalo otra vez.', 'The notification service of the browser is not answering. Try again.'),
  rate_limited: t('Demasiadas peticiones seguidas. Espera un momento.', 'Too many requests. Wait a moment.'),
  send_failed: t('El aparato no ha recibido la orden.', 'The device did not get the command.'),
  stop_failed: t('El aparato no ha confirmado la parada.', 'The device did not confirm it stopped.'),
  stop_unconfirmed: t('El aparato no ha confirmado la parada.', 'The device did not confirm it stopped.'),
  provider_error: t('El proveedor ha rechazado la petición.', 'The provider refused the request.'),
};

/** The reasons the drivers give, matched by their text. */
const REASONS: ReadonlyArray<readonly [string, (provider: string) => string]> = [
  [
    'authentication failed',
    (p) =>
      p === 'OpenShock'
        ? t('OpenShock no reconoce ese token.', 'OpenShock does not recognise that token.')
        : t(`${p} no reconoce el usuario o la clave.`, `${p} does not recognise the username or the key.`),
  ],
  ['lacks the permission to use shockers', () => t('Al token de OpenShock le falta el permiso shockers.use.', 'The OpenShock token lacks the shockers.use permission.')],
  ['permission denied', (p) => t(`${p} no te da permiso para usar este aparato.`, `${p} does not let you use this device.`)],
  ['must allow vibration', () => t('El código para compartir de PiShock tiene que permitir la vibración. Hace falta para parar.', 'The PiShock share code has to allow vibration. Stopping needs it.')],
  ['does not allow this mode', (p) => t(`El código para compartir de ${p} no permite este modo.`, `The ${p} share code does not allow this mode.`)],
  ['needs V3 firmware', (p) => t(`El hub necesita el firmware V3. Actualízalo en ${p}.`, `The hub needs V3 firmware. Update it in ${p}.`)],
  ['share is locked', (p) => t(`El código para compartir está bloqueado en ${p}.`, `The share code is locked in ${p}.`)],
  ['intensity is above', (p) => t(`La intensidad supera el límite puesto en ${p}.`, `The intensity is above the limit set in ${p}.`)],
  ['duration is above', (p) => t(`La duración supera el límite puesto en ${p}.`, `The duration is above the limit set in ${p}.`)],
  ['is paused', (p) => t(`Está en pausa en ${p}. Reactívalo allí.`, `It is paused in ${p}. Resume it there.`)],
  ['shocker not found', (p) => t(`${p} no encuentra ese aparato.`, `${p} cannot find that device.`)],
  ['rate limited', (p) => t(`Demasiadas peticiones a ${p}. Espera un momento.`, `Too many requests to ${p}. Wait a moment.`)],
  ['server error', (p) => t(`${p} está fallando ahora mismo.`, `${p} is having problems right now.`)],
  ['is not at this address', () => t('En esa dirección no hay un OpenShock.', 'There is no OpenShock at that address.')],
  ['cable phone is not connected', () => t('El USB no está conectado.', 'USB is not connected.')],
  ['cable phone did not answer', () => t('El USB no responde.', 'USB is not answering.')],
  // Of this server, and no provider is in between.
  ['The hub is offline', () => t('El hub no está conectado.', 'The hub is not connected.')],
  ['The hub did not answer', () => t('El hub no responde.', 'The hub is not answering.')],
  ['hub is offline', (p) => t(`El hub no está conectado a ${p}.`, `The hub is not connected to ${p}.`)],
  ['credentials cannot be read', () => CODES.credentials_unavailable!],
  ['No account is linked', () => t('El Wi-Fi no está conectado.', 'Wi-Fi is not connected.')],
  ['hub did not take the order', () => t('El hub no ha recibido la orden.', 'The hub did not get the command.')],
  ['did not answer', (p) => t(`${p} no responde.`, `${p} is not answering.`)],
  ['unexpected answer', (p) => t(`${p} ha dado una respuesta inesperada.`, `${p} gave an unexpected answer.`)],
];

export function explainReason(detail: string): string {
  const provider = /^(PiShock|OpenShock)\b/.exec(detail)?.[1] ?? t('El proveedor', 'The provider');
  const known = REASONS.find(([text]) => detail.includes(text));
  return known ? known[1](provider) : t(`El proveedor dice: ${detail}`, `The provider says: ${detail}`);
}

export function explainCode(code: string, detail?: string): string {
  const text = CODES[code] ?? t('Ha fallado el servidor. Inténtalo otra vez.', 'The server failed. Try again.');
  if (!detail) return text;
  if (code === 'provider_error' || code === 'send_failed') return explainReason(detail);
  return code === 'stop_failed' ? `${text} ${explainReason(detail)}` : text;
}

/** What went wrong away from the server, already in words. */
export class Explained extends Error {}

/** Nothing answered: no network, or no server at the other end. Trying again later can work by itself. */
export const unreachable = (error: unknown) => !(error instanceof ApiError || error instanceof ZodError);

export function explain(error: unknown): string {
  if (error instanceof ApiError) return explainCode(error.code, error.detail);
  if (error instanceof Explained) return error.message;
  if (error instanceof DOMException && error.name === 'AbortError') return CODES.cancelled!;
  if (error instanceof ZodError) return t('El servidor ha dado una respuesta inesperada. Recarga la página.', 'The server gave an unexpected answer. Reload the page.');
  return t('No hay conexión con el servidor. Comprueba tu red.', 'Cannot reach the server. Check your network.');
}
