const time = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const short = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', hour12: false });
const day = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long' });

export const clockTime = (at: number) => time.format(at);
export function untilTime(iso: string) {
  const at = new Date(iso);
  const today = at.toDateString() === new Date().toDateString();
  return today ? `las ${short.format(at)}` : `el ${day.format(at)} a las ${short.format(at)}`;
}
export const pad = (n: number) => String(n).padStart(2, '0');
export const modeLabel = { vibrate: 'Vibración', sound: 'Sonido', shock: 'Electro' } as const;
export const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'] as const;
export const providerName = { pishock: 'PiShock', openshock: 'OpenShock' } as const;
export const touchLabel = { arrastre: 'Deslizar', anillos: 'Anillos', toque: 'Toque', azar: 'Azar', ritmo: 'Ritmo', corazon: 'Corazón', juegos: 'Juegos' } as const;
export const gameLabel = { ruleta: 'Ruleta', adivina: 'Adivina' } as const;
export const rhythmLabel = { pulso: 'Pulso', ola: 'Ola', subida: 'Subida', latido: 'Latido', escalones: 'Escalones' } as const;
export const ruleLabel = { late: 'Late', sube: 'Sube', pasa: 'Si pasa', baja: 'Si baja' } as const;
export const secondsText = (ms: number) => `${(ms / 1000).toLocaleString('es-ES')} s`;
