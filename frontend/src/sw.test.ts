// Connect 2.0 T026.02/T026.04: the service worker shows only fixed copy from
// a push, reports "displayed" and "opened" separately, and a click opens a
// Connect link that the app re-authorizes.
import source from '../public/sw.js?raw';
import offlinePage from '../public/offline.html?raw';
import { expect, it, vi } from 'vitest';

type Listener = (event: Record<string, unknown>) => void;

function loadWorker() {
  const origin = 'https://work.example/app/';
  const offlineURL = origin + 'offline.html';
  const stored = new Map<string, Map<string, Response>>();
  const listeners: Record<string, Listener> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const fetches: { url: string; body: unknown }[] = [];
  const opened: string[] = [];
  const setAppBadge = vi.fn(async () => {});
  const self = {
    location: { origin: 'https://work.example' },
    skipWaiting: vi.fn(),
    navigator: { setAppBadge },
    registration: {
      scope: 'https://work.example/app/',
      showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
      }),
    },
    clients: {
      matchAll: vi.fn<
        () => Promise<
          {
            url: string;
            navigate: (url: string) => Promise<unknown>;
            focus: () => Promise<unknown>;
          }[]
        >
      >(async () => []),
      openWindow: vi.fn(async (url: string) => {
        opened.push(url);
      }),
      claim: vi.fn(),
    },
    addEventListener: (type: string, listener: Listener) => {
      listeners[type] = listener;
    },
  };
  const fetch = vi.fn(async (url: URL | Request, init?: { body: string }) => {
    if (url instanceof Request && url.url === offlineURL) {
      return new Response(offlinePage, { headers: { 'Content-Type': 'text/html' } });
    }
    if (init) fetches.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response('{}');
  });
  const cacheKey = (key: string | Request) => (typeof key === 'string' ? key : key.url);
  const caches = {
    keys: async () => [...stored.keys()],
    delete: async (name: string) => stored.delete(name),
    open: async (name: string) => {
      const entries = stored.get(name) ?? new Map<string, Response>();
      stored.set(name, entries);
      return {
        match: async (key: string | Request) => entries.get(cacheKey(key))?.clone(),
        put: async (key: string | Request, response: Response) => {
          entries.set(cacheKey(key), response);
        },
      };
    },
  };
  new Function('self', 'fetch', 'caches', source)(self, fetch, caches);
  async function dispatch(type: string, event: Record<string, unknown> = {}) {
    let done: Promise<unknown> = Promise.resolve();
    let response: Promise<Response> | undefined;
    listeners[type]({
      ...event,
      waitUntil: (p: Promise<unknown>) => (done = p),
      respondWith: (p: Promise<Response>) => (response = p),
    });
    await done;
    return response;
  }
  return { dispatch, shown, fetches, opened, setAppBadge, fetch, stored, self, origin, offlineURL };
}

const push = (payload: unknown) => ({ data: { json: () => payload } });

it('shows fixed copy, sets the badge and reports displayed for the device', async () => {
  const worker = loadWorker();
  await worker.dispatch(
    'push',
    push({
      title: 'Mentioned in chat',
      body: 'Open Workspace for details.',
      eventId: 'event-1',
      companyId: 'company-1',
      conversationId: 'room-1',
      deviceId: 'device-1',
      badge: 3,
      text: 'secret message body',
    }),
  );
  expect(worker.shown).toHaveLength(1);
  expect(worker.shown[0].title).toBe('Mentioned in chat');
  expect(JSON.stringify(worker.shown[0])).not.toContain('secret');
  expect(worker.shown[0].options.tag).toBe('room-1');
  expect(worker.setAppBadge).toHaveBeenCalledWith(3);
  expect(worker.fetches).toEqual([
    {
      url: 'https://work.example/app/api/companies/company-1/communication/notifications/event-1/receipt',
      body: { deviceId: 'device-1', state: 'displayed' },
    },
  ]);
});

it('ignores a push without valid ids', async () => {
  const worker = loadWorker();
  await worker.dispatch('push', push({ title: 'x', eventId: '../../etc', companyId: 'c' }));
  await worker.dispatch('push', push('not an object'));
  expect(worker.shown).toHaveLength(0);
  expect(worker.fetches).toHaveLength(0);
});

it('a click reports opened and opens the Connect link that the app re-authorizes', async () => {
  const worker = loadWorker();
  const close = vi.fn();
  await worker.dispatch('notificationclick', {
    notification: {
      close,
      data: {
        eventId: 'event-1',
        companyId: 'company-1',
        conversationId: 'room-1',
        deviceId: 'device-1',
      },
    },
  });
  expect(close).toHaveBeenCalled();
  expect(worker.fetches[0].body).toEqual({ deviceId: 'device-1', state: 'opened' });
  expect(worker.opened).toEqual([
    'https://work.example/app/#connect?company=company-1&notification=event-1',
  ]);
});

it('shows an Inbox attention alert separately from chat and opens the Inbox', async () => {
  const worker = loadWorker();
  await worker.dispatch(
    'push',
    push({
      title: 'Task assigned',
      body: 'Open Workspace for details.',
      eventId: 'event-2',
      companyId: 'company-1',
      attentionId: 'attention-1',
      deviceId: 'device-1',
      privateTaskTitle: 'private task details',
    }),
  );
  expect(worker.shown).toHaveLength(1);
  expect(worker.shown[0].title).toBe('Task assigned');
  expect(worker.shown[0].options.tag).toBe('attention-1');
  expect(JSON.stringify(worker.shown[0])).not.toContain('private task details');
  expect(worker.fetches).toEqual([]);
  await worker.dispatch('notificationclick', {
    notification: { close: vi.fn(), data: worker.shown[0].options.data },
  });
  expect(worker.opened).toEqual(['https://work.example/app/#inbox?company=company-1']);
});

it('focuses the existing app for a background call, even when the opened receipt fails', async () => {
  const worker = loadWorker();
  const focus = vi.fn(async () => {});
  const navigate = vi.fn(async (_url: string) => null);
  worker.self.clients.matchAll.mockResolvedValueOnce([
    { url: worker.origin + 'w/company-2/calendar', navigate, focus },
  ]);
  await worker.dispatch(
    'push',
    push({ eventId: 'call-event', companyId: 'company-1', callId: 'call-1', deviceId: 'device-1' }),
  );
  expect(worker.shown[0].options.tag).toBe('call-1');
  worker.fetch.mockRejectedValueOnce(new Error('offline receipt'));
  await worker.dispatch('notificationclick', {
    notification: { close: vi.fn(), data: worker.shown[0].options.data },
  });
  expect(navigate).toHaveBeenCalledWith(
    worker.origin + '#connect?company=company-1&notification=call-event',
  );
  expect(focus).toHaveBeenCalledOnce();
  expect(worker.opened).toEqual([]);
  expect(worker.fetch.mock.lastCall?.[1]).toMatchObject({ method: 'POST', credentials: 'include' });
});

it('does not report displayed or set a badge when the browser refuses the notification', async () => {
  const worker = loadWorker();
  worker.self.registration.showNotification.mockRejectedValueOnce(new Error('permission denied'));
  await expect(
    worker.dispatch(
      'push',
      push({ eventId: 'event-1', companyId: 'company-1', deviceId: 'device-1', badge: 2 }),
    ),
  ).rejects.toThrow('permission denied');
  expect(worker.fetch).not.toHaveBeenCalled();
  expect(worker.setAppBadge).not.toHaveBeenCalled();
});

it('prepares the generic fallback before activation and removes only obsolete Workspace caches', async () => {
  const worker = loadWorker();
  worker.stored.set(
    'workspace-shell-v1',
    new Map([['index.html', new Response('old private data')]]),
  );
  worker.stored.set('unrelated-cache', new Map());
  await worker.dispatch('install');
  expect(worker.fetch.mock.calls[0][0]).toMatchObject({
    url: worker.offlineURL,
    credentials: 'omit',
    cache: 'reload',
  });
  expect(worker.self.skipWaiting).toHaveBeenCalledOnce();
  await worker.dispatch('activate');
  expect(worker.self.clients.claim).toHaveBeenCalledOnce();
  expect([...worker.stored.keys()].sort()).toEqual(['unrelated-cache', 'workspace-shell-v2']);
});

it('does not install when the fallback URL serves other HTML', async () => {
  const worker = loadWorker();
  worker.fetch.mockResolvedValueOnce(
    new Response('<h1>Wrong page</h1>', { headers: { 'Content-Type': 'text/html' } }),
  );
  await expect(worker.dispatch('install')).rejects.toThrow('offline page is unavailable');
  expect(worker.self.skipWaiting).not.toHaveBeenCalled();
});

it('serves live tenant documents without caching them and falls back only on network failure', async () => {
  const worker = loadWorker();
  await worker.dispatch('install');
  const request = new Request(worker.origin + 'w/company-a/overview');
  // Only browsers create navigation requests.
  Object.defineProperty(request, 'mode', { value: 'navigate' });
  for (const body of ['tenant sentinel A', 'tenant sentinel B']) {
    worker.fetch.mockResolvedValueOnce(
      new Response(body, { headers: { 'Content-Type': 'text/html' } }),
    );
    expect(await (await worker.dispatch('fetch', { request }))?.text()).toBe(body);
  }
  worker.fetch.mockResolvedValueOnce(new Response('Forbidden', { status: 403 }));
  expect((await worker.dispatch('fetch', { request }))?.status).toBe(403);
  worker.fetch.mockRejectedValueOnce(new TypeError('offline'));
  expect(await (await worker.dispatch('fetch', { request }))?.text()).toBe(offlinePage);
  expect([...(worker.stored.get('workspace-shell-v2')?.keys() ?? [])]).toEqual([worker.offlineURL]);
});

it('leaves API, authorized file, RSC and prefetch requests outside Cache Storage', async () => {
  const worker = loadWorker();
  for (const [path, headers] of [
    ['api', {}],
    ['api/companies/a/files/private.png', {}],
    ['files/private.png', {}],
    ['icons/private.png', {}],
    ['_next/data/build/w/company-a/overview.json', {}],
    ['w/company-a/overview?_rsc=route', {}],
    ['_next/static/chunks/main.js', { RSC: '1' }],
    ['_next/static/chunks/main.js', { 'Next-Router-Prefetch': '1' }],
    ['_next/static/chunks/main.js', { 'Next-Router-Segment-Prefetch': '/tree' }],
    ['_next/static/chunks/main.js', { 'Sec-Purpose': 'prefetch' }],
    ['_next/static/chunks/main.js', { Range: 'bytes=0-10' }],
    ['_next/static/chunks/main.js', { Authorization: 'Bearer placeholder' }],
    ['_next/static/chunks/main.js?token=abc', {}],
  ] as [string, Record<string, string>][]) {
    const request = new Request(worker.origin + path, { headers });
    expect(await worker.dispatch('fetch', { request })).toBeUndefined();
  }
  expect(worker.fetch).not.toHaveBeenCalled();
  expect(worker.stored.size).toBe(0);
});

it('stores public static responses in its own cache and does not store HTML or private responses under asset URLs', async () => {
  const worker = loadWorker();
  const nextChunk = worker.origin + '_next/static/chunks/main.js';
  worker.stored.set('unrelated-cache', new Map([[nextChunk, new Response('unrelated')]]));
  for (const url of [nextChunk, worker.origin + 'assets/index-AbCd1029.js']) {
    const request = new Request(url, { credentials: 'include' });
    worker.fetch.mockResolvedValueOnce(
      new Response('public asset', { headers: { 'Content-Type': 'application/javascript' } }),
    );
    expect(await (await worker.dispatch('fetch', { request }))?.text()).toBe('public asset');
    expect(worker.fetch.mock.lastCall?.[0]).toMatchObject({ url, credentials: 'omit' });
    expect(await (await worker.dispatch('fetch', { request }))?.text()).toBe('public asset');
  }
  expect(worker.fetch).toHaveBeenCalledTimes(2);
  worker.fetch.mockResolvedValueOnce(
    new Response('surprise HTML', { headers: { 'Content-Type': 'text/html' } }),
  );
  worker.fetch.mockResolvedValueOnce(
    new Response('private SVG', {
      headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'private' },
    }),
  );
  for (const path of ['favicon.svg', 'workspace-mark.svg']) {
    const url = worker.origin + path;
    await worker.dispatch('fetch', { request: new Request(url) });
    expect(worker.stored.get('workspace-shell-v2')?.has(url)).toBe(false);
  }
});
