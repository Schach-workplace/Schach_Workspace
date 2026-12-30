import { company, expect, signIn, test } from './fixtures/workspace';

test('E13 explains unavailable calling and attachments on the local unconfigured stack', async ({
  page,
  baseURL,
}) => {
  test.skip(
    process.env.QA_UNCONFIGURED_MEDIA !== '1',
    'Requires the unconfigured disposable stack.',
  );
  test.setTimeout(120_000);
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(baseURL!).hostname);
  await signIn(page.request, 'founder');
  const readiness = await page.request.get(company + '/communication/readiness');
  expect(readiness.status()).toBe(200);
  expect(await readiness.json()).toMatchObject({
    features: {
      calls: { available: false, reason: 'not_configured' },
      mediaScanning: { available: false, reason: 'not_configured' },
    },
  });
  const response = await page.request.get(company + '/conversations');
  expect(response.status()).toBe(200);
  const { conversations } = (await response.json()) as {
    conversations: { title: string; kind: string }[];
  };
  const title = 'QA provider readiness';
  if (!conversations.some((room) => room.title === title)) {
    const created = await page.request.post(company + '/conversations', {
      data: { title, kind: 'group', participantIds: ['u-member'] },
    });
    expect(created.status()).toBe(200);
  }

  const attemptedWrites: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (
      request.method() === 'POST' &&
      /^\/api\/companies\/[^/]+\//.test(path) &&
      /\/(?:calls|media)(?:\/|$)/.test(path)
    )
      attemptedWrites.push(path);
  });
  await page.goto('/w/c-schach/connect');
  await page.getByRole('button', { name: /^QA provider readiness/ }).click({ timeout: 45_000 });
  const calling = page.getByRole('status', { name: 'Calls unavailable' });
  const attachments = page.getByRole('status', { name: 'Attachments unavailable' });
  await expect(calling).toContainText('Calling is not set up on this server yet.', { timeout: 30_000 });
  const voiceCall = page.getByRole('button', { name: 'Voice call', exact: true });
  await expect(voiceCall).toHaveAttribute('aria-disabled', 'true');
  await voiceCall.dispatchEvent('click');
  await expect(calling).toBeVisible();
  await page.getByRole('button', { name: 'Attach media', exact: true }).click();
  await expect(attachments).toContainText('this server has no file scanner configured');
  await expect(page.getByLabel('Choose photo or video')).toHaveAttribute('aria-disabled', 'true');
  expect(attemptedWrites).toEqual([]);
});
