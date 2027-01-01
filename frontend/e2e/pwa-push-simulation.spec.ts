import { company, expect, signIn, test } from './fixtures/workspace';

test.skip(
  process.env.QA_BROWSER_PUSH_SIMULATION !== '1',
  'Local Chromium push simulation is opt-in.',
);

for (const [kind, payloadTag] of [
  ['mention', { conversationId: 'qa-room' }],
  ['call', { callId: 'qa-call' }],
  ['inbox', { attentionId: 'qa-inbox' }],
] as const) {
  test(`E11 delivers and handles a browser-injected ${kind} push`, async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(origin).hostname);
    await context.grantPermissions(['notifications'], { origin });
    await signIn(page.request, 'founder');
    const cdp = await context.newCDPSession(page);
    let registrationId: string | undefined;
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      registrationId =
        registrations.find(
          (item: { scopeURL: string; isDeleted: boolean }) =>
            item.scopeURL === origin + '/' && !item.isDeleted,
        )?.registrationId ?? registrationId;
    });
    await cdp.send('ServiceWorker.enable');
    // The founder belongs to both companies. Open the other company's tab first.
    await page.goto('/w/c-meridian/overview');
    await expect(page.locator('.app-shell')).toBeVisible();
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await page.waitForFunction(async () =>
      (await navigator.serviceWorker.ready).active?.state === 'activated',
    );
    await expect.poll(() => registrationId).toBeDefined();

    const worker = context.serviceWorkers().find((item) => item.url() === origin + '/sw.js');
    expect(worker).toBeDefined();
    const browser = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return {
        permission: Notification.permission,
        scope: registration.scope,
        subscribed: !!(await registration.pushManager.getSubscription()),
      };
    });
    expect(browser).toEqual({ permission: 'granted', scope: origin + '/', subscribed: false });

    const eventId = 'qa-missing-' + kind;
    const data = { companyId: 'c-schach', eventId, ...payloadTag, deviceId: 'qa-device' };
    const title = 'Local QA ' + kind;
    const receiptPath = company + '/communication/notifications/' + eventId + '/receipt';
    const receipts: { source: boolean; message: unknown }[] = [];
    context.on('request', (request) => {
      if (new URL(request.url()).pathname === receiptPath) {
        receipts.push({ source: !!request.serviceWorker(), message: request.postDataJSON() });
      }
    });
    const expectedTag = Object.values(payloadTag)[0];
    // The worker's own showNotification must have finished before the page asks
    // for the notification. A read that comes earlier can miss it for good, and
    // this list also tells a push that never arrived from one that was refused.
    await worker!.evaluate(() => {
      const scope = self as unknown as {
        registration: ServiceWorkerRegistration;
        qaShown: { tag?: string; error?: string }[];
      };
      const show = scope.registration.showNotification.bind(scope.registration);
      scope.qaShown = [];
      scope.registration.showNotification = (title, options) =>
        show(title, options).then(
          () => void scope.qaShown.push({ tag: options?.tag }),
          (error) => {
            scope.qaShown.push({ tag: options?.tag, error: String(error) });
            throw error;
          },
        );
    });
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin,
      registrationId: registrationId!,
      data: JSON.stringify({
        ...data,
        title,
        body: 'Open Workspace for details.',
        privateText: 'fixture-private-text',
      }),
    });
    await expect
      .poll(() => worker!.evaluate(() => (self as unknown as { qaShown: unknown[] }).qaShown))
      .toEqual([{ tag: expectedTag }]);
    await expect.poll(() => page.evaluate(async (tag) => {
      const registration = await navigator.serviceWorker.ready;
      const notification = (await registration.getNotifications({ tag }))[0];
      return notification ? { title: notification.title, data: notification.data, tag: notification.tag } : null;
    }, expectedTag)).toEqual({ title, data, tag: expectedTag });

    const target = kind !== 'inbox' ? page.waitForResponse(response =>
      new URL(response.url()).pathname === company + '/communication/notifications/' + eventId + '/target',
    ) : undefined;
    await worker!.evaluate(async (tag) => {
      const scope = self as unknown as { registration: ServiceWorkerRegistration };
      const [notification] = await scope.registration.getNotifications({ tag });
      if (!notification) throw new Error('The displayed notification is no longer available.');
      const click = new (
        globalThis as unknown as {
          NotificationEvent: new (type: string, init: { notification: Notification }) => Event;
        }
      ).NotificationEvent('notificationclick', { notification });
      self.dispatchEvent(click);
    }, expectedTag);

    if (kind === 'inbox') {
      await expect(page).toHaveURL(/\/w\/c-schach\/inbox$/);
      await expect(page.getByRole('heading', { name: 'Inbox', exact: true }).first()).toBeVisible();
      expect(receipts).toEqual([]);
    } else {
      await expect(page).toHaveURL(/\/w\/c-schach\/connect$/);
      expect([403, 404]).toContain((await target!).status());
      await expect(page.getByText('This notification is no longer available.')).toBeVisible();
      await expect
        .poll(() => receipts)
        .toEqual([
          { source: true, message: { deviceId: 'qa-device', state: 'displayed' } },
          { source: true, message: { deviceId: 'qa-device', state: 'opened' } },
        ]);
    }
  });
}

test('E11 real browser permission denial leaves push unsubscribed', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(origin).hostname);
  const cdp = await context.newCDPSession(page);
  const { targetInfo } = await cdp.send('Target.getTargetInfo');
  expect(targetInfo.browserContextId).toBeTruthy();
  await cdp.send('Browser.setPermission', {
    browserContextId: targetInfo.browserContextId,
    origin,
    permission: { name: 'notifications' },
    setting: 'denied',
  });
  await signIn(page.request, 'founder');
  await page.route('**/api/communication/web-push', (route) =>
    route.fulfill({
      json: { enabled: true, publicKey: 'invalid-test-key' },
    }),
  );
  const deviceWrites: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() !== 'GET' && /\/devices(?:\/|$)/.test(path)) deviceWrites.push(path);
  });
  await page.goto('/w/c-schach/inbox');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  expect(await page.evaluate(() => Notification.permission)).toBe('denied');
  await page.getByRole('button', { name: 'Turn on for this browser' }).click();
  await expect(
    page.getByText('Notifications are blocked for Workspace. Allow them in your browser settings.'),
  ).toBeVisible();
  expect(
    await page.evaluate(
      async () => !!(await (await navigator.serviceWorker.ready).pushManager.getSubscription()),
    ),
  ).toBe(false);
  expect(deviceWrites).toEqual([]);
});
