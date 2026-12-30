// Lets the installed app open without a network, and a tab that was open before a new version go on with its own files. The
// build fills in the constants. Each version has its own cache, with one page and exactly the files that page may ask for.
const BUILD = '__BUILD__';
const CACHE = 'concurrent-' + BUILD;
/** Each file, and the name that it is kept under, which changes with what is in it. The page says different things on each server, so it is always read again. */
const FILES = __FILES__;
/** Kept once somebody asks for them. Most people never do. */
const ON_USE = __ON_USE__;
const PAGE = '/';
/** The name by which the code asks for each file. Only a browser without import maps gets to ask for it. */
const NAMES = __NAMES__, NAMED = __NAMED__;

/** The server answers with the page when there is no such file, which happens while it changes from one version to another. */
const isFile = (path, answer) => answer.ok && (path === PAGE || !answer.headers.get('content-type')?.startsWith('text/html'));

self.addEventListener('install', (e) => e.waitUntil(fill().then(() => self.skipWaiting())));
async function fill() {
  const mine = await caches.open(CACHE);
  await Promise.all(
    Object.entries(FILES).map(async ([path, name]) => {
      // What did not change is here already, or the page has just brought it.
      const here = path !== PAGE && (await caches.match(name));
      const file = here && isFile(path, here) ? here : await fetch(path, { cache: path === name && path !== PAGE ? 'default' : 'reload' });
      // And while it changes, the page may still be the one from before. The browser tries again later.
      if (!isFile(path, file) || (path === PAGE && !(await file.clone().text()).includes(`data-build="${BUILD}"`))) throw new TypeError(`${path} is not there`);
      await mine.put(name, file);
    }),
  );
  for (const path of ON_USE) {
    const file = await caches.match(path);
    if (file) await mine.put(path, file);
  }
}

self.addEventListener('activate', (e) => e.waitUntil(clean().then(() => self.clients.claim())));
/** The caches of other versions go, but for those that have a tab open: src/control/version.ts. */
async function clean() {
  const { held = [] } = (await navigator.locks?.query()) ?? {};
  const used = [CACHE, ...held.map(({ name }) => name)];
  const names = await caches.keys();
  // The next one is filling its own.
  if (self.registration.installing || self.registration.waiting) return;
  await Promise.all(names.filter((name) => !used.includes(name)).map((name) => caches.delete(name)));
}

// The API, /config and sign-in are none of these files, so they always go to the network untouched.
self.addEventListener('fetch', (e) => {
  const { pathname: path, origin } = new URL(e.request.url);
  if (e.request.method !== 'GET' || origin !== location.origin) return;
  const kept = (name) => caches.open(CACHE).then((c) => c.match(name));
  if (e.request.mode === 'navigate') {
    e.waitUntil(clean());
    if (path === PAGE || path.startsWith('/g/')) e.respondWith(fetch(e.request).catch(async () => (await kept(PAGE)) ?? Response.error()));
  } else if (path === PAGE) return;
  else if (Object.hasOwn(FILES, path)) e.respondWith(kept(FILES[path]).then((hit) => hit ?? fetch(e.request)));
  else if (ON_USE.includes(path)) e.respondWith(kept(path).then((hit) => hit ?? keep(path, e.request)));
  else if (Object.hasOwn(NAMES, path)) e.respondWith(new Response(NAMED.replace('*";', NAMES[path] + '";'), { headers: { 'content-type': 'text/javascript' } }));
  // Of a tab from before.
  else if (path.startsWith('/assets/')) e.respondWith(caches.match(path).then((hit) => hit ?? fetch(e.request)));
});
async function keep(path, request) {
  const file = await fetch(request);
  if (isFile(path, file)) await (await caches.open(CACHE)).put(path, file.clone());
  return file;
}

// A message says that somebody put their device on. Without one, something changed on a device that this person wears:
// in the Android app that never shows, the app takes it as a sign to read the device and draw its own notification.
self.addEventListener('push', (e) => {
  const spanish = navigator.language.startsWith('es');
  const { title, ...rest } = e.data?.json() ?? { title: 'ConCurrent', tag: 'worn-changed', silent: true, body: spanish ? 'Tu aparato ha cambiado.' : 'Your device has changed.' };
  e.waitUntil(self.registration.showNotification(title, { icon: '/icon-192.png', badge: '/badge-96.png', ...rest }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(([open]) => (open ? open.focus() : self.clients.openWindow('/'))));
});
