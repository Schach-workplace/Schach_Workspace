// Connect 2.0 T026.02/T026.04: the service worker shows only fixed copy from
// a push, reports "displayed" and "opened" separately, and a click opens a
// Connect link that the app re-authorizes.
import source from '../public/sw.js?raw';
import { expect, it, vi } from 'vitest';

type Listener = (event: Record<string, unknown>) => void;

function loadWorker() {
  const listeners: Record<string, Listener> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const fetches: { url: string; body: unknown }[] = [];
  const opened: string[] = [];
  const setAppBadge = vi.fn(async () => {});
  const self = {
    location: { origin: 'https://work.example' },
    navigator: { setAppBadge },
    registration: {
      scope: 'https://work.example/app/',
      showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
      }),
    },
    clients: {
      matchAll: vi.fn(async () => []),
      openWindow: vi.fn(async (url: string) => {
        opened.push(url);
      }),
      claim: vi.fn(),
    },
    addEventListener: (type: string, listener: Listener) => {
      listeners[type] = listener;
    },
  };
  const fetch = vi.fn(async (url: URL, init: { body: string }) => {
    fetches.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response('{}');
  });
  new Function('self', 'fetch', 'caches', source)(self, fetch, {});
  async function dispatch(type: string, event: Record<string, unknown>) {
    let done: Promise<unknown> = Promise.resolve();
    listeners[type]({ ...event, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  }
  return { dispatch, shown, fetches, opened, setAppBadge };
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
      data: { eventId: 'event-1', companyId: 'company-1', conversationId: 'room-1', deviceId: 'device-1' },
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
  await worker.dispatch('push', push({
    title: 'Task assigned', body: 'Open Workspace for details.',
    eventId: 'event-2', companyId: 'company-1', attentionId: 'attention-1',
    deviceId: 'device-1', privateTaskTitle: 'private task details',
  }));
  expect(worker.shown).toHaveLength(1);
  expect(worker.shown[0].title).toBe('Task assigned');
  expect(worker.shown[0].options.tag).toBe('attention-1');
  expect(JSON.stringify(worker.shown[0])).not.toContain('private task details');
  expect(worker.fetches).toEqual([]);
  await worker.dispatch('notificationclick', {
    notification: { close: vi.fn(), data: worker.shown[0].options.data },
  });
  expect(worker.opened).toEqual(['https://work.example/app/#inbox']);
});
