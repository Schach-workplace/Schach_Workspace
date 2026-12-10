// Minimal service worker: makes the web app installable and keeps the app
// shell available offline. It never caches /api responses, so company data,
// sessions and files always come from the server.
const CACHE = 'workspace-shell-v1';
const SHELL = ['./', 'index.html', 'manifest.json', 'icons/icon-192.png', 'favicon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope);
  const path = url.pathname.slice(scope.pathname.length - 1);
  if (path.startsWith('/api/') || path === '/api') return;

  // Pages: always try the network so a deploy is picked up immediately;
  // fall back to the cached shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((c) => c.put('index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('index.html')),
    );
    return;
  }

  // Built assets have content hashes in their names, so a cached copy is
  // always correct. Fonts and icons rarely change.
  if (path.startsWith('/assets/') || path.startsWith('/fonts/') || path.startsWith('/icons/')) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((c) => c.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});
