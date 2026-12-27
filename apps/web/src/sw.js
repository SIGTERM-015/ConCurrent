// Lets the installed app open without a network. The build fills in the two constants, so every release has its
// own cache, holding one page and exactly the files that page asks for.
const CACHE = 'concurrent-__BUILD__';
const FILES = __FILES__;

self.addEventListener('install', (e) => {
  const files = FILES.map((path) => new Request(path, { cache: 'reload' }));
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(files)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Nothing is ever added to the cache here. The API, /config and sign-in are not in FILES, so they always go to
// the network untouched.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const cached = (path) => caches.open(CACHE).then((c) => c.match(path));
  if (e.request.mode === 'navigate') {
    const page = url.pathname === '/' || url.pathname.startsWith('/g/');
    if (page) e.respondWith(fetch(e.request).catch(async () => (await cached('/')) ?? Response.error()));
  } else if (url.pathname !== '/' && FILES.includes(url.pathname)) {
    e.respondWith(cached(url.pathname).then((hit) => hit ?? fetch(e.request)));
  }
});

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
