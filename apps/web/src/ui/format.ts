import { locale, t } from './language';

const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const short = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' });
const list = new Intl.ListFormat(locale);

export const clockTime = (at: number) => time.format(at);
export const shortTime = (iso: string) => short.format(new Date(iso));
/** Today, yesterday or the date. */
export function dayText(iso: string) {
  const at = new Date(iso).toDateString();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (at === new Date().toDateString()) return t('Hoy', 'Today');
  return at === yesterday.toDateString() ? t('Ayer', 'Yesterday') : day.format(new Date(iso));
}
/** Goes after "until". */
export function untilTime(iso: string) {
  const at = new Date(iso);
  const today = at.toDateString() === new Date().toDateString();
  if (today) return t(`las ${short.format(at)}`, short.format(at));
  return t(`el ${day.format(at)} a las ${short.format(at)}`, `${day.format(at)} at ${short.format(at)}`);
}
export const untilText = (iso: string) => `${t('Hasta', 'Until')} ${untilTime(iso)}`;
export const pad = (n: number) => String(n).padStart(2, '0');
export const number = (n: number) => n.toLocaleString(locale);
export const percent = (n: number | string) => t(`${n} %`, `${n}%`);
export const secondsText = (ms: number) => `${number(ms / 1000)} s`;
/** How long something took, to the tenth of a second while that means anything. */
export function lengthText(ms: number) {
  if (ms < 9950) return `${number(Math.max(1, Math.round(ms / 100)) / 10)} s`;
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes ? [`${minutes} min`, ...(seconds % 60 ? [`${seconds % 60} s`] : [])].join(' ') : `${seconds} s`;
}
export const listText = (items: readonly string[]) => list.format(items);
/** A device of another person. */
export const theirs = (device: string, owner: string) => t(`${device} de ${owner}`, `${owner}'s ${device}`);

/** Whose it is goes with it, unless it is of this person. */
export const nameFor = (d: { name: string; owner: boolean; ownerName: string | null }) => (d.owner || !d.ownerName ? d.name : theirs(d.name, d.ownerName));

export const PAUSED = t('En pausa', 'Paused');
export const NO_NAME = t('Sin nombre', 'No name');
export const kindLabel = { member: t('Una persona', 'One person'), guest: t('Enlace público', 'Public link'), key: t('Clave de API', 'API key') };
export const pageLabel = { Control: 'Control', Access: t('Acceso', 'Access'), Devices: t('Aparatos', 'Devices'), Account: t('Tu cuenta', 'Your account') };
/** Who used a device. It opens from Control. */
export const HISTORY = t('Historial', 'History');
export const modeLabel = { vibrate: t('Vibración', 'Vibration'), sound: t('Sonido', 'Sound'), shock: t('Electro', 'Shock') };
export const dayNames = t(['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'], ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
export const wayLabel = { usb: 'USB', wifi: 'Wi-Fi' } as const;
/** What a hub that has this server as its own is called, in every language. */
export const BRIDGE = 'ConCurrent Bridge';
/** The usual server of OpenShock, as a name. Its address has no capitals. */
export const OPENSHOCK_APP = 'OpenShock.app';
export const providerName = { pishock: 'PiShock', openshock: 'OpenShock' } as const;
export const touchLabel = {
  slide: t('Deslizar', 'Slide'),
  rings: t('Anillos', 'Rings'),
  tap: t('Toque', 'Tap'),
  random: t('Azar', 'Random'),
  rhythm: t('Ritmo', 'Rhythm'),
  heart: t('Corazón', 'Heart'),
  games: t('Juegos', 'Games'),
};
export const gameLabel = { roulette: t('Ruleta', 'Roulette'), guess: t('Adivina', 'Guess') };
export const rhythmLabel = {
  pulse: t('Pulso', 'Pulse'),
  wave: t('Ola', 'Wave'),
  ramp: t('Subida', 'Ramp'),
  heartbeat: t('Latido', 'Heartbeat'),
  steps: t('Escalones', 'Steps'),
};
export const ruleLabel = { beats: t('Latidos', 'Beats'), gradual: 'Gradual', above: t('Por encima', 'Above'), below: t('Por debajo', 'Below') };
