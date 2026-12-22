// Member prejoin lifecycle and failure recovery against a disposable real server.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const base = process.env.SCHACH_SMOKE_URL;
assert(base && ['127.0.0.1', 'localhost'].includes(new URL(base).hostname) && new URL(base).port !== '8080');
assert(process.argv.includes('--allow-demo-mutations'));
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.SCHACH_CHROMIUM || undefined,
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const timeout = { timeout: 15000 };

async function api(context, path, method = 'GET', data) {
  const result = await context.request.fetch(base + '/api' + path, { method, data, headers: { Origin: base } });
  assert(result.ok(), `${method} ${path} failed (${result.status()})`);
  return result.json();
}

async function captureTracks(page) {
  await page.addInitScript(() => {
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.prejoinTracks = [];
    navigator.mediaDevices.getUserMedia = async (...args) => {
      const stream = await getUserMedia(...args);
      window.prejoinTracks.push(...stream.getTracks());
      return stream;
    };
  });
}

const roomButton = (page, title) => page.locator('.meeting-row').filter({ hasText: title }).getByRole('button', { name: /^(Start|Join).*meeting$/i });
const prejoin = (page) => page.locator('.meeting-prejoin');
const liveTracks = (page) => page.evaluate(() => window.prejoinTracks.filter((track) => track.readyState === 'live').length);
const fail = (route) => route.fulfill({ status: 503, json: { error: { code: 'temporary_failure', message: 'Temporary prejoin failure' } } });
const waitForTracks = (page) => page.waitForFunction(() => window.prejoinTracks.some((track) => track.readyState === 'live'), undefined, timeout);

async function end(page) {
  await page.getByRole('button', { name: 'End meeting for everyone', exact: true }).click();
  await page.getByRole('button', { name: 'End for everyone', exact: true }).click();
  await page.locator('.connect-call-screen').waitFor({ state: 'hidden', ...timeout });
}

try {
  const hostContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const memberContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  const host = await api(hostContext, '/auth/login', 'POST', { email: 'founder@schach.demo', password: 'SchachDemo!2026' });
  const member = await api(memberContext, '/auth/login', 'POST', { email: 'member@schach.demo', password: 'SchachDemo!2026' });
  const company = host.companies[0].id;
  const root = `/companies/${company}`;
  const create = async (kind) => {
    const title = `Prejoin ${kind} ${Date.now()}`;
    const room = await api(hostContext, `${root}/conversations`, 'POST', { kind: 'group', title, participantIds: [member.user.id] });
    const meeting = await api(hostContext, `${root}/meetings`, 'POST', {
      conversationId: room.id, retryKey: `prejoin-${kind}-${Date.now()}`, title, kind: 'instant',
      timeZone: 'UTC', durationMinutes: 30, inviteeIds: [member.user.id], callKind: kind,
    });
    return { title, path: `${root}/meetings/${meeting.id}`, occurrenceId: meeting.occurrences[0].id };
  };
  const video = await create('video');
  const lobbyPath = `${video.path}/lobby?occurrenceId=${video.occurrenceId}`;
  await api(hostContext, `${video.path}/lobby/settings`, 'POST', { occurrenceId: video.occurrenceId, lobbyMode: 'everyone' });
  const hostPage = await hostContext.newPage();
  const memberPage = await memberContext.newPage();
  await Promise.all([captureTracks(hostPage), captureTracks(memberPage)]);
  await hostPage.goto(`${base}/#calendar`);
  const videoRow = hostPage.locator('.meeting-row').filter({ hasText: video.title });
  await videoRow.getByRole('button', { name: 'Meeting options' }).click();
  await videoRow.getByRole('button', { name: 'Lobby', exact: true }).click();
  const capacityDialog = hostPage.getByRole('dialog', { name: `Lobby · ${video.title}` });
  const seats = capacityDialog.getByRole('spinbutton', { name: /Seats/ });
  await seats.waitFor(timeout);
  const initial = (await api(hostContext, lobbyPath)).lobby;
  assert(initial.maxCapacity >= initial.capacity);
  assert.equal(Number(await seats.inputValue()), initial.capacity);
  assert.equal(Number(await seats.getAttribute('max')), initial.maxCapacity);
  await seats.fill(String(initial.maxCapacity + 1));
  await capacityDialog.getByRole('button', { name: 'Save seats' }).click();
  await capacityDialog.getByText(`Choose a capacity from 2 to ${initial.maxCapacity}.`, { exact: true }).waitFor(timeout);
  const refused = await hostContext.request.fetch(`${base}/api${video.path}/lobby/settings`, {
    method: 'POST', data: { occurrenceId: video.occurrenceId, capacity: initial.maxCapacity + 1 }, headers: { Origin: base },
  });
  assert(!refused.ok(), 'server accepted more than the configured capacity');
  assert.equal((await api(hostContext, lobbyPath)).lobby.capacity, initial.capacity);
  await capacityDialog.getByRole('button', { name: 'Close dialog' }).click();
  console.log('PASS M05 effective lobby capacity and maximum agree with server and reject over-limit changes');
  await roomButton(hostPage, video.title).click();
  await waitForTracks(hostPage);
  await hostPage.route((url) => url.pathname.endsWith(`${video.path}/start`), fail, { times: 1 });
  await prejoin(hostPage).getByRole('button', { name: 'Join now' }).click();
  await hostPage.getByText('Temporary prejoin failure', { exact: true }).waitFor(timeout);
  assert.equal(await liveTracks(hostPage), 0);
  assert.equal(await prejoin(hostPage).getByRole('button', { name: 'Join now' }).isEnabled(), false);
  await prejoin(hostPage).getByRole('button', { name: 'Test again' }).click();
  await waitForTracks(hostPage);
  await prejoin(hostPage).getByRole('button', { name: 'Join now' }).click();
  await hostPage.locator('.connect-call-screen').waitFor(timeout);
  console.log('PASS M08 failed start releases preview and requires fresh device test before joining');

  await memberPage.goto(`${base}/#calendar`);
  await memberPage.route((url) => url.pathname.endsWith(`${video.path}/lobby`), fail, { times: 1 });
  await roomButton(memberPage, video.title).click();
  await memberPage.getByText('Temporary prejoin failure', { exact: true }).waitFor(timeout);
  await prejoin(memberPage).getByRole('button', { name: 'Test again' }).click();
  await prejoin(memberPage).getByRole('button', { name: 'Join meeting' }).waitFor(timeout);
  await memberPage.waitForFunction(() => ![...document.querySelectorAll('.meeting-prejoin button')].find((button) => button.textContent === 'Join meeting')?.disabled);
  assert.equal(await memberPage.getByText('Temporary prejoin failure', { exact: true }).count(), 0);
  console.log('PASS M03 transient first lobby read recovers without reopening');

  let respondJoin;
  let confirmCommit;
  const heldResponse = new Promise((resolve) => { respondJoin = resolve; });
  const committed = new Promise((resolve) => { confirmCommit = resolve; });
  await memberPage.route((url) => url.pathname.endsWith(`${video.path}/lobby/join`), async (route) => {
    const response = await route.fetch();
    confirmCommit(response.ok());
    await heldResponse;
    await route.fulfill({ response });
  }, { times: 1 });
  await prejoin(memberPage).getByRole('button', { name: 'Join meeting' }).click();
  let commitTimer;
  try {
    assert(await Promise.race([committed, new Promise((resolve) => { commitTimer = setTimeout(() => resolve(false), timeout.timeout); })]), 'join request must have committed');
    assert.equal((await api(memberContext, lobbyPath)).you.state, 'waiting');
    await prejoin(memberPage).getByRole('button', { name: 'Cancel' }).click();
  } finally { clearTimeout(commitTimer); respondJoin(); }
  await prejoin(memberPage).waitFor({ state: 'hidden', ...timeout });
  assert.equal((await api(memberContext, lobbyPath)).you.state, 'left');
  assert(!(await api(hostContext, lobbyPath)).entries.some((entry) => entry.userId === member.user.id && entry.state === 'waiting'));
  assert.equal(await liveTracks(memberPage), 0);
  console.log('PASS M02 Cancel during committed in-flight admission withdraws the host queue and preview');

  await roomButton(memberPage, video.title).click();
  await prejoin(memberPage).getByRole('button', { name: /Join meeting|Ask again/ }).click();
  await memberPage.getByText('You are in the lobby. The host will let you in.', { exact: true }).waitFor(timeout);
  await waitForTracks(memberPage);
  await end(hostPage);
  await memberPage.getByText('This meeting has ended.', { exact: true }).waitFor(timeout);
  assert.equal(await liveTracks(memberPage), 0);
  assert.equal(await prejoin(memberPage).getByLabel('Camera preview').count(), 0);
  assert.equal(await memberPage.locator('.connect-call-screen').count(), 0);
  console.log('PASS M01 a host ending an occurrence releases a waiting member’s real capture tracks');

  const voice = await create('audio');
  await hostPage.goto(`${base}/#calendar`);
  await roomButton(hostPage, voice.title).click();
  await prejoin(hostPage).getByRole('checkbox', { name: 'Join muted' }).click();
  assert.equal(await prejoin(hostPage).getByLabel('Camera preview').count(), 0);
  assert.equal(await prejoin(hostPage).getByRole('checkbox', { name: 'Join with camera' }).count(), 0);
  await prejoin(hostPage).getByRole('button', { name: 'Join now' }).click();
  await hostPage.locator('.connect-call-screen').waitFor(timeout);
  await hostPage.locator('button[data-lk-source="microphone"][data-lk-enabled="false"]').waitFor(timeout);
  assert.equal(await liveTracks(hostPage), 0);
  await end(hostPage);
  console.log('PASS M20 voice prejoin omits camera and starts with microphone muted');
} finally {
  await browser.close();
}
