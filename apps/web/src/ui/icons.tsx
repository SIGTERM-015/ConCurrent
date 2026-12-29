import { isNightly } from './sky';

const PATHS = {
  Control: 'M7 19c-3-7-2-15 5-16 7-1 10 5 9 10 M10 21c-3-5-4-12 0-14 4-3 9 1 7 6-1 3-1 5 0 7 M13 19c-2-4-3-8-1-9 2-1 3 1 2 4',
  Access: 'M3 19c0-4 3-6 7-6s7 2 7 6 M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7 M17 5a3 3 0 0 1 0 6 M19 14q3 1 3 5',
  games: 'M6 4h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2V6q0-2 2-2z M8 8h.1 M12 12h.1 M16 16h.1',
  Devices: 'M9 2h6l1 5 2 2v6l-2 2-1 5H9l-1-5-2-2V9l2-2z M9 8h6v8H9z',
  link: 'm8 14 6-6 M10 6l2-2a5 5 0 0 1 7 7l-3 3 M14 18l-2 2a5 5 0 0 1-7-7l3-3',
  key: 'M8 19a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M11 12l8-8 M16 7l3 3 M13.500 9.500l2 2',
  account: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 21c0-4 4-6 8-6s8 2 8 6',
  slide: 'M12 3v18 M8 7l4-4 4 4 M8 17l4 4 4-4',
  rings: 'M12 3a9 9 0 1 0 .01 0 M12 8a4 4 0 1 0 .01 0',
  tap: 'M12 10a4 4 0 1 0 .01 0 M12 6V3 M6.500 8.500 4.500 6.500 M17.500 8.500l2-2',
  random: 'M3 7h4l10 10h4 M3 17h4l3-3 M14 10l3-3h4 M18 4l3 3-3 3 M18 14l3 3-3 3',
  rhythm: 'M2 12h4l3-7 5 14 3-9 2 2h3',
  heart: 'M12 20C5 15 3 12 3 8.500a4.500 4.500 0 0 1 9-1.500 4.500 4.500 0 0 1 9 1.500C21 12 19 15 12 20z',
  roulette: 'M12 2.500a9.500 9.500 0 1 0 .01 0 M12 6.500v.1 M16.800 9.200v.1 M16.800 14.700v.1 M12 17.400v.1 M7.200 14.700v.1 M7.200 9.200v.1',
  guess: 'M8 8.500a4 4 0 1 1 5.500 3.700q-1.500.8-1.500 2.800 M12 19.500v.1',
  chevron: 'm7 10 5 5 5-5',
  /** The three modes, under the names that the server gives them. */
  vibrate: 'M10 5h4q1.700 0 1.700 1.700v10.600q0 1.700-1.700 1.700h-4q-1.700 0-1.700-1.700V6.700Q8.300 5 10 5z M5.300 8 3.700 10l1.600 2-1.600 2 1.600 2 M18.700 8l1.600 2-1.600 2 1.600 2-1.600 2',
  sound: 'M3.500 9.500v5H7l4.500 4v-13l-4.500 4z M15 9.500a3.800 3.800 0 0 1 0 5 M17.700 6.800a7.600 7.600 0 0 1 0 10.400',
  shock: 'M13.500 2.500 5.500 13.500h5.700L10 21.500l8.500-11.500h-5.900z',
  plus: 'M12 5v14 M5 12h14',
  minus: 'M5 12h14',
  usb: 'M12 20.500a1.800 1.800 0 1 0 .01-3.600 1.800 1.800 0 0 0 0 3.600 M12 16.900V3.500 M9.700 6 12 3.300 14.300 6 M12 15l-4.500-2.700V9.700 M7.500 9.700a1.100 1.100 0 1 0 0-2.200 1.100 1.100 0 0 0 0 2.200 M12 12.500l4.500-2.600V8 M15.300 5.600h2.400V8h-2.400z',
  wifi: 'M3.500 9.800a12.300 12.300 0 0 1 17 0 M6.500 13.200a8 8 0 0 1 11 0 M9.500 16.500a3.700 3.700 0 0 1 5 0 M12 19.700v.1',
  pencil: 'M4.500 19.500l1-4L16 5q1-1 2 0l1 1q1 1 0 2L8.500 18.500z M14 7l3 3',
  /** A row that goes to another screen. The one of `chevron` opens something here. */
  forward: 'm10 7 5 5-5 5',
  history: 'M4 12a8.300 8.300 0 1 0 2.600-6 M3.500 3.800v4.500H8 M12 8v4.500l3 1.800',
} as const;

type IconName = keyof typeof PATHS;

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
