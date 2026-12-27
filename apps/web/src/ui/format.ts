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

export const pageLabel = { Control: 'Control', Acceso: t('Acceso', 'Access'), Aparatos: t('Aparatos', 'Devices') };
export const modeLabel = { vibrate: t('Vibración', 'Vibration'), sound: t('Sonido', 'Sound'), shock: t('Electro', 'Shock') };
export const dayNames = t(['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'], ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
export const providerName = { pishock: 'PiShock', openshock: 'OpenShock' } as const;
export const touchLabel = {
  arrastre: t('Deslizar', 'Slide'),
  anillos: t('Anillos', 'Rings'),
  toque: t('Toque', 'Tap'),
  azar: t('Azar', 'Random'),
  ritmo: t('Ritmo', 'Rhythm'),
  corazon: t('Corazón', 'Heart'),
  juegos: t('Juegos', 'Games'),
};
export const gameLabel = { ruleta: t('Ruleta', 'Roulette'), adivina: t('Adivina', 'Guess') };
export const rhythmLabel = {
  pulso: t('Pulso', 'Pulse'),
  ola: t('Ola', 'Wave'),
  subida: t('Subida', 'Ramp'),
  latido: t('Latido', 'Heartbeat'),
  escalones: t('Escalones', 'Steps'),
};
export const ruleLabel = { late: t('Latidos', 'Beats'), sube: 'Gradual', pasa: t('Por encima', 'Above'), baja: t('Por debajo', 'Below') };
