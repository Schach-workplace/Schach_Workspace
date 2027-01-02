import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { company, destination, expect, signIn, test } from './fixtures/workspace';

// The meeting is real. Its call, its minutes and the media server are not: this stack has neither LiveKit nor a speech
// service. The media connection opens and never answers, so the meeting stays on the screen.
test.use({
  launchOptions: { args: ['--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
  serviceWorkers: 'block',
});

const callId = 'qa-minutes-call';
const callPath = `${company}/calls/${callId}`;
const minutes = (over: object = {}) => ({
  state: 'listening', reason: '', transcriptId: '', recapId: '', summary: false, checked: false, pending: 0, gaps: 0,
  startedAt: new Date().toISOString(), endedAt: '', retentionDays: 0, canControl: true, ...over,
});

type Routes = Record<string, () => object | null>;
/** Serves the call by `METHOD path-after-call`; null and every other path are 404. @returns what was written. */
async function serveCall(page: Page, routes: Routes) {
  const writes: string[] = [];
  await page.route((url) => url.pathname === callPath || url.pathname.startsWith(callPath + '/'), async (route) => {
    const key = `${route.request().method()} ${new URL(route.request().url()).pathname.slice(callPath.length)}`;
    if (route.request().method() !== 'GET') writes.push(key);
    const answer = routes[key]?.();
    await route.fulfill(answer ? { json: answer } : { status: 404, json: { error: 'Not found.', code: 'not_found' } });
  });
  return writes;
}

async function planMeeting(page: Page) {
  await signIn(page.request, 'founder');
  const title = 'QA site review ' + randomUUID();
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
  const occurrence = meeting.occurrences[0];
  return {
    title, meeting, occurrence,
    cancel: () => page.request.post(`${company}/meetings/${meeting.id}/cancel`, {
      data: { expectedVersion: meeting.version, occurrenceId: occurrence.id },
    }),
  };
}
type Planned = Awaited<ReturnType<typeof planMeeting>>;

const callRoutes = ({ meeting, occurrence }: Planned): Routes => {
  const call = { id: callId, conversationId: meeting.conversationId, kind: 'audio', version: 1, state: 'active', createdBy: 'u-founder' };
  return {
    'GET ': () => ({ call }),
    'POST /token': () => ({
      token: 'qa-token', url: 'wss://livekit.qa.invalid', call,
      meeting: { meetingId: meeting.id, occurrenceId: occurrence.id, publishSources: ['microphone'] },
    }),
    'POST /participant': () => ({ ok: true }),
  };
};

async function joinMeeting(page: Page, { title, meeting, occurrence }: Planned) {
  // The media client gives up 5 seconds after it asked. Here nobody answers, so it waits for the whole test.
  await page.addInitScript(() => {
    const real = window.setTimeout.bind(window);
    window.setTimeout = ((run: TimerHandler, ms?: number, ...args: unknown[]) => real(run, ms === 5000 ? 120_000 : ms, ...args)) as typeof window.setTimeout;
  });
  await page.routeWebSocket(/livekit\.qa\.invalid/, () => undefined);
  await page.route(/livekit\.qa\.invalid/, (route) => route.abort());
  await page.route(`**${company}/meetings/${meeting.id}/start`, (route) => route.fulfill({ json: { callId, occurrenceId: occurrence.id } }));
  await page.goto(destination('meetings'));
  await page.getByRole('searchbox', { name: 'Find a meeting' }).fill(title);
  await page.getByRole('button', { name: new RegExp(`^(Start|Join) ${title}$`) }).click();
  await page.getByRole('button', { name: 'Join now', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Voice meeting' })).toBeVisible();
}

/** The same meeting, as the calendar shows it when it is over. */
async function openPastMeeting(page: Page, { title, occurrence }: Planned) {
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const past = { ...occurrence, title, startAt: ago(2), endAt: ago(1), endedAt: ago(1), status: 'ended', callIds: [callId] };
  await page.route((url) => url.pathname === company + '/meetings', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { occurrences: [past], timeZone: 'UTC', complete: true } })
      : route.continue());
  await page.goto(destination('meetings'));
  await page.reload(); // a meeting that is still open ends here; the address alone may not change the page
  await page.getByRole('button', { name: 'Past', exact: true }).or(page.getByRole('tab', { name: 'Past', exact: true })).click();
  await page.getByRole('button', { name: 'Details, ' + title, exact: true }).click();
}

test('the meeting shows that it is written down, tells it once, and the host can stop it', async ({ page }) => {
  const planned = await planMeeting(page);
  let state = minutes();
  const writes = await serveCall(page, {
    ...callRoutes(planned),
    'GET /minutes': () => state,
    'POST /minutes/stop': () => (state = minutes({ state: 'off', reason: 'meeting_switch' })),
  });
  try {
    await joinMeeting(page, planned);
    const sign = page.getByRole('status', { name: /^Minutes on\./ });
    const notice = page.getByRole('alertdialog', { name: 'This meeting is being written down' });
    await expect(sign).toBeVisible();
    await expect(notice).toContainText('The text is kept until the host deletes it.');
    await notice.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(notice).toBeHidden();
    // Later answers do not bring it back.
    await page.waitForResponse((res) => new URL(res.url()).pathname === callPath + '/minutes', { timeout: 20_000 });
    await expect(notice).toBeHidden();
    await expect(sign).toBeVisible();

    const more = page.getByRole('button', { name: 'More meeting tools', exact: true });
    const question = page.getByRole('dialog', { name: 'Stop the minutes?' });
    await more.click();
    await page.getByRole('button', { name: 'Stop minutes', exact: true }).click();
    await question.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(writes).not.toContain('POST /minutes/stop');
    await expect(more).toBeFocused();
    await more.click();
    await page.getByRole('button', { name: 'Stop minutes', exact: true }).click();
    await question.getByRole('button', { name: 'Stop minutes', exact: true }).click();
    await expect(question).toBeHidden();
    await expect(sign).toBeHidden();
    expect(writes.filter((write) => write === 'POST /minutes/stop')).toHaveLength(1);
  } finally {
    await planned.cancel();
  }
});

test('the details of a past meeting open the minutes', async ({ page }) => {
  const planned = await planMeeting(page);
  const recap = {
    id: 'qa-recap', state: 'approved', origin: 'auto', mine: false, createdBy: 'u-founder', createdAt: new Date().toISOString(),
    sources: [], summary: [{ text: 'The slab is poured on Monday.', segmentIds: [] }], items: [], eligibleUserIds: [], recipientIds: ['u-founder', 'u-member'],
    canCreateTasks: false,
  };
  await serveCall(page, {
    'GET /minutes': () => minutes({ state: 'ready', recapId: recap.id, transcriptId: 'qa-record', summary: true }),
    'GET /recaps': () => ({ recaps: [recap] }),
    'GET /recap-sources': () => ({ available: true, canCreate: false, complete: true, transcripts: [], segments: [] }),
    ['GET /recaps/' + recap.id]: () => ({ recap }),
  });
  try {
    await openPastMeeting(page, planned);
    await expect(page.getByText('The minutes are ready.')).toBeVisible();
    await page.getByRole('button', { name: 'See minutes', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Minutes', exact: true });
    await expect(dialog.getByRole('heading', { name: 'What was agreed' })).toBeVisible();
    await expect(dialog).toContainText('The slab is poured on Monday.');
    await expect(dialog).toContainText('Written by the computer. Not checked by a person.');
  } finally {
    await planned.cancel();
  }
});

test('a server without minutes changes nothing', async ({ page }) => {
  const planned = await planMeeting(page);
  await serveCall(page, callRoutes(planned));
  try {
    const asked = page.waitForResponse((res) => new URL(res.url()).pathname === callPath + '/minutes');
    await joinMeeting(page, planned);
    expect((await asked).status()).toBe(404);
    await expect(page.getByRole('status', { name: /^Minutes/ })).toHaveCount(0);
    await expect(page.getByRole('alertdialog', { name: 'This meeting is being written down' })).toHaveCount(0);
    await page.getByRole('button', { name: 'More meeting tools', exact: true }).click();
    await expect(page.getByText(/^Minutes |written down/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /(Stop|Start) minutes/ })).toHaveCount(0);

    await openPastMeeting(page, planned);
    await expect(page.getByRole('button', { name: 'Meeting recap', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'See minutes' })).toHaveCount(0);
  } finally {
    await planned.cancel();
  }
});
