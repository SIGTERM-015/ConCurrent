// Addresses and saved settings had Spanish names. Bookmarks, open tabs and browsers still have them: this takes each to its
// new name before anything else reads it. It goes away on its own: delete it with its two tests and its import in main.tsx.

/** The parts of an address, under the pages of then. */
const PLACES: Record<string, string> = {
  acceso: 'access', aparatos: 'devices', anadir: 'add', avanzado: 'advanced', avisar: 'tell', clave: 'key', conexion: 'connection', cuenta: 'account',
  emparejar: 'pair', enlace: 'link', generales: 'general', historial: 'history', integraciones: 'integrations', invitacion: 'invitation', invitar: 'invite', nombre: 'name', permisos: 'permissions',
  persona: 'person', programa: 'program', pulsera: 'band', servidor: 'server', vibrar: 'vibrate',
};
const KEYS: Record<string, string> = {
  'concurrent-aparatos': 'concurrent-devices', 'concurrent-idioma': 'concurrent-language', 'concurrent-pulseras': 'concurrent-bands',
  'concurrent-integraciones': 'concurrent-integrations', 'concurrent-tema': 'concurrent-theme', 'concurrent-toque': 'concurrent-touch', 'concurrent-vias': 'concurrent-ways',
};
/** What `concurrent-toque` had inside. */
const VALUES: Record<string, Record<string, string>> = {
  touch: { arrastre: 'slide', anillos: 'rings', toque: 'tap', azar: 'random', ritmo: 'rhythm', corazon: 'heart', juegos: 'games' },
  rhythm: { pulso: 'pulse', ola: 'wave', subida: 'ramp', latido: 'heartbeat', escalones: 'steps' },
  rule: { late: 'beats', sube: 'gradual', pasa: 'above', baja: 'below' },
  game: { ruleta: 'roulette', adivina: 'guess' },
};
const renamed = (table: Record<string, string>, name: string) => (Object.hasOwn(table, name) ? table[name]! : name);

function moveAddress() {
  const { pathname, search, hash } = location;
  const query = search.replace(/([?&])boton(?=[=&]|$)/, '$1button');
  // Only under a page of then: a sign-in form has steps of its own in the hash.
  const old = /^#\/?(acceso|aparatos|control\/historial)(?=\/|$)/i.test(hash);
  // Somebody may have typed the page in capitals. What comes after it was always written by us.
  const place = old ? '#/' + hash.replace(/^#\/?([^/]+)/, (_, page: string) => page.toLowerCase()).split('/').map((part) => renamed(PLACES, part)).join('/') : hash;
  if (query !== search || place !== hash) history.replaceState(history.state, '', pathname + query + place);
}

function touchOf(saved: string) {
  const how = JSON.parse(saved) as Record<string, unknown> | null;
  for (const [name, table] of Object.entries(VALUES)) if (typeof how?.[name] === 'string') how[name] = renamed(table, how[name]);
  return JSON.stringify(how);
}
function moveSaved() {
  for (const [from, to] of Object.entries(KEYS)) {
    try {
      const saved = localStorage.getItem(from);
      if (saved === null) continue;
      // What is there under the new name is newer.
      if (localStorage.getItem(to) === null) localStorage.setItem(to, from === 'concurrent-toque' ? touchOf(saved) : saved);
      localStorage.removeItem(from);
    } catch {
      /* Private mode, or something else wrote there. */
    }
  }
}

moveAddress();
moveSaved();
// Somebody may open an old one with the page there. This listener is the first, so the rest read the new one.
addEventListener('hashchange', moveAddress);

export {};
