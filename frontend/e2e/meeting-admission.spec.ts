import { randomUUID } from 'node:crypto';
import { company, destination, expect, signIn, test } from './fixtures/workspace';

test('fifteen guests can ask together and three pending decisions stay independent', async ({ page, browser, playwright, baseURL }) => {
  await signIn(page.request, 'founder');
  const title = 'QA guest admission ' + randomUUID();
  const room = await page.request.post(company + '/conversations', {
    data: { kind: 'dm', title: '', public: false, participantIds: ['u-member'] },
  });
  expect(room.status()).toBe(200);
  const create = await page.request.post(company + '/meetings', {
    data: {
      title, retryKey: randomUUID(), kind: 'one_time', timeZone: 'UTC',
      localStart: new Date(Date.now() + 8 * 60_000).toISOString().slice(0, 16),
      durationMinutes: 30, reminderMinutes: -1, inviteeIds: ['u-member'],
      conversationId: (await room.json()).id,
    },
  });
  expect(create.status()).toBe(200);
  const meeting = await create.json();
  const occurrenceId = meeting.occurrences[0].id;
  const path = company + '/meetings/' + meeting.id;
  const phone = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const clients = await Promise.all(Array.from({ length: 14 }, () => playwright.request.newContext({
    baseURL, extraHTTPHeaders: { Origin: new URL(baseURL!).origin },
  })));

  try {
    await page.goto(destination('meetings'));
    await page.getByRole('searchbox', { name: 'Find a meeting' }).fill(title);
    await page.getByRole('button', { name: 'Guest link, ' + title, exact: true }).click();
    await page.getByRole('spinbutton', { name: 'Uses' }).fill('15');
    const [issued] = await Promise.all([
      page.waitForResponse((res) => res.url().endsWith('/guest-links') && res.request().method() === 'POST'),
      page.getByRole('button', { name: 'Create guest link', exact: true }).click(),
    ]);
    expect(issued.status()).toBe(200);
    const { token, link, url } = await issued.json();
    expect(link.maxUses).toBe(15);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Details, ' + title, exact: true }).click();
    await page.getByRole('button', { name: 'More for ' + title, exact: true }).click();
    await page.getByText('Guests and their links', { exact: true }).first().click();

    const phonePage = await phone.newPage();
    const invite = new URL(url);
    await phonePage.goto(invite.pathname + invite.hash);
    await phonePage.getByLabel('Your name').fill('QA guest 15');
    const browserGuest = async () => {
      type Guest = { id: string; version: number; displayName: string };
      let report!: (guest: Guest) => void;
      const committed = new Promise<Guest>((resolve) => { report = resolve; });
      await phonePage.route('**/api/meeting-guest/redeem', async (route) => {
        const sent = await route.fetch();
        expect(sent.status()).toBe(200);
        const data = await sent.json();
        await route.abort('connectionreset');
        report(data.guest);
      }, { times: 1 });
      await phonePage.getByRole('button', { name: 'Ask to join', exact: true }).click();
      const original = await committed;
      await phone.clearCookies();
      const recovering = phonePage.waitForResponse((res) => res.url().endsWith('/meeting-guest/redeem'));
      await phonePage.goto(invite.pathname + invite.hash);
      const recovered = await recovering;
      expect(recovered.status()).toBe(200);
      expect(recovered.request().postDataJSON().recoverOnly).toBe(true);
      expect((await recovered.json()).guest.id).toBe(original.id);
      return original;
    };
    const guests = await Promise.all([...clients.map(async (guest, i) => {
      const displayName = 'QA guest ' + String(i + 1).padStart(2, '0');
      const sent = await guest.post('/api/meeting-guest/redeem', { data: { token, displayName } });
      expect(sent.status()).toBe(200);
      return (await sent.json()).guest as { id: string; version: number; displayName: string };
    }), browserGuest()]);
    await expect(phonePage.getByRole('heading', { name: /Waiting for/ })).toBeVisible();
    const list = page.getByRole('list', { name: 'Meeting guests' });
    const row = (i: number) => list.getByRole('listitem').filter({ hasText: guests[i].displayName });
    await expect(list.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(15);

    let release!: () => void;
    let intercept!: () => void;
    const delivered = new Promise<void>((resolve) => { intercept = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/guests/' + guests[0].id + '/admit', async (route) => {
      intercept();
      await held;
      await route.continue();
    });
    try {
      await row(0).getByRole('button', { name: 'Approve', exact: true }).click();
      await delivered;
      await expect(row(0).getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
      await row(1).getByRole('button', { name: 'Approve', exact: true }).click();
      await row(2).getByRole('button', { name: 'Reject', exact: true }).click();
      await expect(row(1).getByText('Approved', { exact: false })).toBeVisible();
      await expect(row(2).getByText('Rejected', { exact: false })).toBeVisible();
    } finally {
      release();
    }
    await expect(row(0).getByText('Approved', { exact: false })).toBeVisible();
    await expect(list.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(12);

    const sharingTab = await page.context().newPage();
    try {
      await sharingTab.goto(destination('meetings'));
      await sharingTab.getByRole('searchbox', { name: 'Find a meeting' }).fill(title);
      await sharingTab.getByRole('button', { name: 'Guest link, ' + title, exact: true }).click();
      const [secondLink] = await Promise.all([
        sharingTab.waitForResponse((res) => res.url().endsWith('/guest-links') && res.request().method() === 'POST'),
        sharingTab.getByRole('button', { name: 'Create guest link', exact: true }).click(),
      ]);
      expect(secondLink.status()).toBe(200);
      const copy = sharingTab.getByRole('button', { name: 'Copy link', exact: true });
      await expect(copy).toBeVisible();
      const revoked = await page.request.post(path + '/guest-links/' + (await secondLink.json()).link.id + '/revoke', { data: {} });
      expect(revoked.status()).toBe(200);
      await expect(copy).toBeHidden();
    } finally {
      await sharingTab.close();
    }
  } finally {
    await phone.close();
    await Promise.all(clients.map((client) => client.dispose()));
    await page.request.post(path + '/cancel', { data: { expectedVersion: meeting.version, occurrenceId } });
  }
});
