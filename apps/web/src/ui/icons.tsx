import { isNightly } from './sky';

const PATHS = {
  Control: 'M7 19c-3-7-2-15 5-16 7-1 10 5 9 10 M10 21c-3-5-4-12 0-14 4-3 9 1 7 6-1 3-1 5 0 7 M13 19c-2-4-3-8-1-9 2-1 3 1 2 4',
  Acceso: 'M3 19c0-4 3-6 7-6s7 2 7 6 M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7 M17 5a3 3 0 0 1 0 6 M19 14q3 1 3 5',
  juegos: 'M6 4h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2V6q0-2 2-2z M8 8h.1 M12 12h.1 M16 16h.1',
  Aparatos: 'M9 2h6l1 5 2 2v6l-2 2-1 5H9l-1-5-2-2V9l2-2z M9 8h6v8H9z',
  enlace: 'm8 14 6-6 M10 6l2-2a5 5 0 0 1 7 7l-3 3 M14 18l-2 2a5 5 0 0 1-7-7l3-3',
  clave: 'M8 19a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M11 12l8-8 M16 7l3 3 M13.500 9.500l2 2',
  cuenta: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 21c0-4 4-6 8-6s8 2 8 6',
  arrastre: 'M12 3v18 M8 7l4-4 4 4 M8 17l4 4 4-4',
  anillos: 'M12 3a9 9 0 1 0 .01 0 M12 8a4 4 0 1 0 .01 0',
  toque: 'M12 10a4 4 0 1 0 .01 0 M12 6V3 M6.500 8.500 4.500 6.500 M17.500 8.500l2-2',
  azar: 'M3 7h4l10 10h4 M3 17h4l3-3 M14 10l3-3h4 M18 4l3 3-3 3 M18 14l3 3-3 3',
  ritmo: 'M2 12h4l3-7 5 14 3-9 2 2h3',
  corazon: 'M12 20C5 15 3 12 3 8.500a4.500 4.500 0 0 1 9-1.500 4.500 4.500 0 0 1 9 1.500C21 12 19 15 12 20z',
  ruleta: 'M12 2.500a9.500 9.500 0 1 0 .01 0 M12 6.500v.1 M16.800 9.200v.1 M16.800 14.700v.1 M12 17.400v.1 M7.200 14.700v.1 M7.200 9.200v.1',
  adivina: 'M8 8.500a4 4 0 1 1 5.500 3.700q-1.500.8-1.500 2.800 M12 19.500v.1',
  signal: 'M2 13h4l2-7 4 13 3-10 2 4h5',
  chevron: 'm7 10 5 5 5-5',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, class: cls }: { name: IconName; class?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" class={cls}>
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Brand() {
  return (
    <div class="brand">
      <Mark />
      <span>ConCurrent</span>
      {isNightly() && <small>Nightly</small>}
    </div>
  );
}

function Mark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 36 36">
      <path d="M5 25V15.5a13 13 0 0 1 26 0V28M9.6 32.5V15.5a8.4 8.4 0 0 1 16.8 0V33.5M20.2 13L15.2 20.5H20.8L16.2 29" />
    </svg>
  );
}
