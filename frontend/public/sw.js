const CACHE_PREFIX = 'workspace-shell-v';
const CACHE = `${CACHE_PREFIX}2`;
const OFFLINE_URL = new URL('offline.html', self.registration.scope).href;
const PUBLIC_FILES = new Set([
  'favicon.svg',
  'manifest.json',
  'meeting-brand.webp',
  'schach-logo.webp',
  'workspace-mark.svg',
  'fonts/chivo-latin-variable.woff2',
  'fonts/ibm-plex-sans-latin-variable.woff2',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
]);
const MIME_TYPES = {
  css: /^text\/css$/,
  js: /^(?:application|text)\/(?:javascript|ecmascript)$/,
  mjs: /^(?:application|text)\/(?:javascript|ecmascript)$/,
  json: /^application\/(?:json|manifest\+json)$/,
  png: /^image\/png$/,
  svg: /^image\/svg\+xml$/,
  webp: /^image\/webp$/,
  woff2: /^font\/woff2$/,
};

function publicAssetType(path) {
  const built =
    /^_next\/static\/[\w./-]+$/.test(path) ||
    /^assets\/[\w-]+-[\w-]{8,}\.(?:css|js|mjs|png|svg|webp|woff2)$/.test(path);
  if (PUBLIC_FILES.has(path) || built) return MIME_TYPES[path.split('.').pop()];
}

function cacheable(response, mime) {
  return (
    response.status === 200 &&
    !response.redirected &&
    !/\b(?:private|no-store)\b/i.test(response.headers.get('Cache-Control') || '') &&
    !/(?:^|,)\s*(?:cookie|authorization|\*)\s*(?:,|$)/i.test(response.headers.get('Vary') || '') &&
    mime.test((response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase())
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const request = new Request(OFFLINE_URL, {
        credentials: 'omit',
        cache: 'reload',
        redirect: 'error',
      });
      const response = await fetch(request);
      if (
        !cacheable(response, /^text\/html$/) ||
        !(await response.clone().text()).includes('name="workspace-offline"')
      ) {
        throw new Error('Workspace offline page is unavailable');
      }
      const cache = await caches.open(CACHE);
      await cache.put(OFFLINE_URL, response);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== CACHE && key.startsWith(CACHE_PREFIX))
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

async function publicAsset(request, mime) {
  const cache = await caches.open(CACHE).catch(() => undefined);
  const hit = await cache?.match(request).catch(() => undefined);
  if (hit) return hit;
  const response = await fetch(new Request(request, { credentials: 'omit' }));
  if (cache && cacheable(response, mime)) {
    // A full or unavailable Cache Storage must not break an online asset load.
    await cache.put(request, response.clone()).catch(() => undefined);
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);

  if (
    path === 'api' ||
    path.startsWith('api/') ||
    url.searchParams.has('_rsc') ||
    request.headers.has('RSC') ||
    request.headers.has('Next-Router-Prefetch') ||
    request.headers.has('Next-Router-Segment-Prefetch') ||
    request.headers.has('Next-Router-State-Tree') ||
    /\bprefetch\b/i.test(request.headers.get('Sec-Purpose') || request.headers.get('Purpose') || '')
  )
    return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE);
        return (await cache.match(OFFLINE_URL)) || Response.error();
      }),
    );
    return;
  }

  if (url.search || request.headers.has('Range') || request.headers.has('Authorization')) return;
  const mime = publicAssetType(path);
  if (mime) event.respondWith(publicAsset(request, mime));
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
  for (const key of [
    'eventId',
    'companyId',
    'conversationId',
    'callId',
    'attentionId',
    'deviceId',
  ]) {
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
    ? '#inbox?' + new URLSearchParams({ company: ids.companyId })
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
  const title =
    typeof data.title === 'string' && data.title ? data.title.slice(0, 80) : 'Workspace';
  const body =
    typeof data.body === 'string' ? data.body.slice(0, 120) : 'Open Workspace for details.';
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
          badge && nav && nav.setAppBadge
            ? nav.setAppBadge(badge).catch(() => undefined)
            : undefined,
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
        if (open)
          return open
            .navigate(url)
            .then((w) => (w || open).focus())
            .catch(() => open.focus());
        return self.clients.openWindow(url);
      }),
    ]),
  );
});
