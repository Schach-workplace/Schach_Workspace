import { randomUUID } from 'node:crypto';
import { bootstrap, company, destination, expect, signIn, test } from './fixtures/workspace';

function dateAfter(days: number) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

test('E07 recurring meeting occurrence edit and RSVP persist for the invitee', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page.request, 'member');
  const organizer = await browser.newContext({ baseURL });
  try {
    await signIn(organizer.request, 'founder');
    expect(
      (await bootstrap(organizer.request)).people.filter((person) => person.active),
    ).toHaveLength(200);
    const key = randomUUID();
    const title = `QA meeting ${key}`;
    const room = await organizer.request.post(`${company}/conversations`, {
      data: { kind: 'dm', title: '', public: false, participantIds: ['u-member'] },
    });
    expect(room.ok()).toBeTruthy();
    const meetingResponse = await organizer.request.post(`${company}/meetings`, {
      data: {
        conversationId: (await room.json()).id,
        title,
        retryKey: key,
        kind: 'recurring',
        recurrence: { frequency: 'weekly', interval: 1, count: 3 },
        timeZone: 'Asia/Kolkata',
        localStart: `${dateAfter(1)}T11:00`,
        durationMinutes: 30,
        reminderMinutes: 10,
        inviteeIds: ['u-member'],
      },
    });
    expect(meetingResponse.ok()).toBeTruthy();
    const meeting = await meetingResponse.json();
    expect(meeting.occurrences).toHaveLength(3);
    const edited = meeting.occurrences[1];
    const path = `${company}/meetings/${meeting.id}`;
    const localStart = `${dateAfter(8)}T14:00`;
    const move = await organizer.request.patch(`${path}/occurrences/${edited.id}`, {
      data: { expectedVersion: edited.version, localStart },
    });
    expect(move.ok()).toBeTruthy();
    const moved = (await move.json()).occurrences.find(
      (occurrence: { id: string }) => occurrence.id === edited.id,
    );
    expect(moved.localStart.slice(0, 16)).toBe(localStart);
    const reply = await page.request.post(`${path}/rsvp`, {
      data: { response: 'accepted', occurrenceId: edited.id, expectedVersion: moved.version },
    });
    expect(reply.ok()).toBeTruthy();
    const detail = await page.request.get(path);
    expect(detail.ok()).toBeTruthy();
    const saved = await detail.json();
    expect(saved.occurrences.map((occurrence: { id: string }) => occurrence.id)).toEqual(
      meeting.occurrences.map((occurrence: { id: string }) => occurrence.id),
    );
    await page.goto(destination('meetings'));
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
    await page.reload();
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
  } finally {
    await organizer.close();
  }
});
