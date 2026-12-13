const time = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const short = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', hour12: false });

export const clockTime = (iso: string | null) => (iso ? time.format(new Date(iso)) : 'sin confirmar');
export const shortTime = (iso: string) => short.format(new Date(iso));
export const pad = (n: number) => String(n).padStart(2, '0');
export const modeLabel = { vibrate: 'Vibración', sound: 'Sonido', shock: 'Electro' } as const;
export const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'] as const;
