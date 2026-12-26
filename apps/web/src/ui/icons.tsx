const PATHS = {
  Control: 'M7 19c-3-7-2-15 5-16 7-1 10 5 9 10 M10 21c-3-5-4-12 0-14 4-3 9 1 7 6-1 3-1 5 0 7 M13 19c-2-4-3-8-1-9 2-1 3 1 2 4',
  Gente: 'M3 19c0-4 3-6 7-6s7 2 7 6 M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7 M17 5a3 3 0 0 1 0 6 M19 14q3 1 3 5',
  Juegos: 'M6 4h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2V6q0-2 2-2z M8 8h.1 M12 12h.1 M16 16h.1',
  Conexiones: 'm8 14 6-6 M10 6l2-2a5 5 0 0 1 7 7l-3 3 M14 18l-2 2a5 5 0 0 1-7-7l3-3',
  Widgets: 'M3 3h7v8H3z M14 3h7v5h-7z M3 15h7v6H3z M14 12h7v9h-7z',
  cuenta: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 21c0-4 4-6 8-6s8 2 8 6',
  band: 'M9 2h6l1 5 2 2v6l-2 2-1 5H9l-1-5-2-2V9l2-2z M9 8h6v8H9z',
  wheel: 'M12 2a10 10 0 1 1-.01 0 M12 8v4l3 2 M12 4v1 M5 16l1-1 M19 16l-1-1',
  wave: 'M2 12h4l3-7 5 14 3-9 2 2h3',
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
    <svg aria-hidden="true" viewBox="0 0 36 36">
      <path d="M17 5C5 4 2 17 6 25c3 7 11 8 15 1 4-6-2-12 0-17 1-3 5-4 8-2M16 9C8 9 6 18 9 24c2 4 7 5 10 0M15 13c-5 0-7 10-2 12m16-13c-6-3-7 5-5 11 2 8-2 10-5 11m12-18c-4-1-5 3-3 8" />
    </svg>
  );
}
