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

// T026.02: Web Push. A push carries fixed copy and opaque ids only, never
// message content. Showing it reports "displayed" and a click reports
// "opened" (T026.04); both are best effort and need this browser's session.
// The click opens Connect, which asks the server to re-authorize the
// notification before anything about the room is shown.
const ID = /^[A-Za-z0-9_-]{1,100}$/;
function pushIds(data) {
  if (!data || typeof data !== 'object') return null;
  const ids = {};
  for (const key of ['eventId', 'companyId', 'conversationId', 'callId', 'attentionId', 'deviceId']) {
    if (typeof data[key] === 'string' && ID.test(data[key])) ids[key] = data[key];
  }
  return ids.eventId && ids.companyId ? ids : null;
}
function receipt(ids, state) {
  if (ids.attentionId || !ids.deviceId) return Promise.resolve();
  const url = new URL(
    'api/companies/' +
      encodeURIComponent(ids.companyId) +
      '/communication/notifications/' +
      encodeURIComponent(ids.eventId) +
      '/receipt',
    self.registration.scope,
  );
  return fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ deviceId: ids.deviceId, state }),
  }).catch(() => undefined);
}
function notificationURL(ids) {
  const hash = ids.attentionId
    ? '#inbox'
    : '#connect?' + new URLSearchParams({ company: ids.companyId, notification: ids.eventId });
  return new URL('./' + hash, self.registration.scope).href;
}

self.addEventListener('push', (event) => {
  let data = null;
  try {
    data = event.data ? event.data.json() : null;
  } catch {
    data = null;
  }
  const ids = pushIds(data);
  if (!ids) return;
  const title = typeof data.title === 'string' && data.title ? data.title.slice(0, 80) : 'Workspace';
  const body = typeof data.body === 'string' ? data.body.slice(0, 120) : 'Open Workspace for details.';
  const badge = Number.isInteger(data.badge) && data.badge > 0 ? data.badge : 0;
  const nav = self.navigator;
  event.waitUntil(
    self.registration
      .showNotification(title, {
        body,
        tag: ids.callId || ids.conversationId || ids.attentionId || ids.eventId,
        icon: new URL('icons/icon-192.png', self.registration.scope).href,
        data: ids,
      })
      .then(() =>
        Promise.all([
          receipt(ids, 'displayed'),
          badge && nav && nav.setAppBadge ? nav.setAppBadge(badge).catch(() => undefined) : undefined,
        ]),
      ),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const ids = pushIds(event.notification.data);
  if (!ids) return;
  const url = notificationURL(ids);
  event.waitUntil(
    Promise.all([
      receipt(ids, 'opened'),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
        const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
        if (open) return open.navigate(url).then((w) => (w || open).focus()).catch(() => open.focus());
        return self.clients.openWindow(url);
      }),
    ]),
  );
});
