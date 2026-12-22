// Owned fictional demo only. Two browser contexts join real LiveKit media via the web UI.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.env.SCHACH_SMOKE_URL;
assert(base && ['127.0.0.1', 'localhost'].includes(new URL(base).hostname) && new URL(base).port !== '8080');
assert(process.argv.includes('--allow-demo-mutations'));
const browserPath = process.env.SCHACH_CHROMIUM || 'chromium';
const expectedDrop = process.argv.includes('--expect-drop');
const syntheticDisplay = process.argv.includes('--synthetic-display');
const guestSharing = process.argv.includes('--guest-sharing');
if (guestSharing) assert(syntheticDisplay && process.argv.includes('--meeting'));
// Optional framing matrix: exercise the real call/meeting UI with differently
// shaped live cameras and independent desktop/phone browser viewports.
const framing = process.argv.includes('--framing');
const framingCaptures = process.env.SCHACH_FRAMING_CAPTURE_DIR;
const callerDevice = process.env.SCHACH_CALLER_DEVICE || 'desktop';
const recipientDevice = process.env.SCHACH_RECIPIENT_DEVICE || 'mobile';
const devices = {
  desktop: { width: 1440, height: 900, cameraWidth: 640, cameraHeight: 360 },
  mobile: { width: 390, height: 844, cameraWidth: 360, cameraHeight: 640 },
};
if (framing) assert(devices[callerDevice] && devices[recipientDevice]);
const profile = await mkdtemp(join(tmpdir(), 'schach-call-background-'));
const browser = spawn(browserPath, [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  '--auto-select-tab-capture-source-by-title=Background regression presentation', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(description, operation, timeout = 45000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await operation()) return;
    await sleep(150);
  }
  throw new Error(`Timed out: ${description}`);
}

const connections = [];
async function cdp(url) {
  const ws = new WebSocket(url);
  connections.push(ws);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let next = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (!msg.id || !pending.has(msg.id)) return;
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  };
  return (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

let endpoint = '';
browser.stderr.on('data', (chunk) => {
  const match = chunk.toString().match(/DevTools listening on (ws:\/\/\S+)/);
  if (match) endpoint = match[1];
});

try {
  await until('Chromium startup', () => !!endpoint);
  const root = await cdp(endpoint);
  const port = new URL(endpoint).port;
  async function page(context, url = 'about:blank') {
    const { targetId } = await root('Target.createTarget', { url, browserContextId: context });
    let target;
    await until('isolated browser target', async () => {
      target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((value) => value.id === targetId);
      return !!target;
    });
    const call = await cdp(target.webSocketDebuggerUrl);
    const evaluate = async (expression, userGesture = false) => {
      const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const api = (path, method = 'GET', body) => evaluate(`(async()=>{
      const r=await fetch(${JSON.stringify('/api' + path)}, {method:${JSON.stringify(method)},credentials:'include',
        headers:{'Content-Type':'application/json'},body:${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))}});
      if(!r.ok)throw Error(${JSON.stringify(path)}+' failed: '+r.status);return r.json();})()`);
    const click = (name) => evaluate(`(()=>{const b=Array.from(document.querySelectorAll('button')).find(x=>
      x.getAttribute('aria-label')===${JSON.stringify(name)}||x.textContent.trim()===${JSON.stringify(name)});
      if(!b)throw Error('Missing control '+${JSON.stringify(name)});b.click()})()`, true);
    const has = (name) => evaluate(`Array.from(document.querySelectorAll('button')).some(x=>
      x.getAttribute('aria-label')===${JSON.stringify(name)}||x.textContent.trim()===${JSON.stringify(name)})`);
    return { targetId, call, evaluate, api, click, has };
  }

  async function setViewport(tab, device, rotated = false) {
    const { width, height } = devices[device];
    await tab.call('Emulation.setDeviceMetricsOverride', {
      width: rotated ? height : width, height: rotated ? width : height,
      deviceScaleFactor: 1, mobile: device === 'mobile',
    });
  }

  async function prepareCamera(tab, device) {
    const { cameraWidth, cameraHeight } = devices[device];
    // The browser's fake camera is commonly landscape-only. Publish a real
    // canvas capture instead so WebRTC transports the requested orientation.
    const source = `(() => {
      if (window.__framingCameraInstalled) return;
      window.__framingCameraInstalled = true;
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        if (!constraints.video) return original(constraints);
        const stream = constraints.audio ? await original({audio: constraints.audio}) : new MediaStream();
        const canvas = document.createElement('canvas');
        canvas.width = ${cameraWidth}; canvas.height = ${cameraHeight};
        const ctx = canvas.getContext('2d'); let frame = 0;
        const draw = () => {
          ctx.fillStyle = '#087fa0'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.strokeStyle = 'white'; ctx.lineWidth = 12; ctx.strokeRect(6, 6, canvas.width - 12, canvas.height - 12);
          ctx.fillStyle = '#ffd54f'; ctx.font = '24px sans-serif'; ctx.fillText('Camera ' + frame++, 20, 50);
        };
        draw(); const timer = setInterval(draw, 66);
        const track = canvas.captureStream(15).getVideoTracks()[0];
        const stop = track.stop.bind(track); track.stop = () => { clearInterval(timer); stop(); };
        stream.addTrack(track); return stream;
      };
    })()`;
    await tab.call('Page.enable');
    await tab.call('Page.addScriptToEvaluateOnNewDocument', { source });
    await tab.evaluate(source);
  }

  async function identity(email, device) {
    const { browserContextId } = await root('Target.createBrowserContext');
    const tab = await page(browserContextId, base + '/#connect');
    await until('application document', () => tab.evaluate('!!document.querySelector("input[type=password]")'));
    if (framing) {
      await setViewport(tab, device);
      await prepareCamera(tab, device);
    }
    const session = await tab.api('/auth/login', 'POST', { email, password: 'SchachDemo!2026' });
    await tab.call('Page.reload', { ignoreCache: true });
    await until('signed-in Connect', () => tab.evaluate('!!document.querySelector(".connect-layout")'));
    if (framing) await prepareCamera(tab, device);
    return { ...tab, session, context: browserContextId };
  }

  const caller = await identity('founder@schach.demo', callerDevice);
  const recipient = await identity('member@schach.demo', recipientDevice);

  async function verifyFraming(tab, ownDevice, otherDevice, label, source = 'camera') {
    const tiles = () => tab.evaluate(`Array.from(document.querySelectorAll('.connect-call-tile[data-source=${source}] video')).filter(v=>v.videoWidth>0 && v.getBoundingClientRect().width>0).map(v=>{
      const figure=v.closest('figure'); const rect=v.getBoundingClientRect(); const tile=figure.getBoundingClientRect();
      const stage=figure.closest('.connect-call-speaker, .connect-call-gallery').getBoundingClientRect();
      const caption=figure.querySelector('figcaption').getBoundingClientRect();
      return {name:figure.getAttribute('aria-label'),w:v.videoWidth,h:v.videoHeight,fit:getComputedStyle(v).objectFit,
        width:rect.width,height:rect.height,inside:rect.left>=tile.left-1&&rect.right<=tile.right+1&&rect.top>=tile.top-1&&rect.bottom<=tile.bottom+1,
        withinStage:rect.left>=stage.left-1&&rect.right<=stage.right+1&&rect.top>=stage.top-1&&rect.bottom<=stage.bottom+1,
        captionFits:!!figure.closest('.connect-call-video-pair')||caption.top>=rect.bottom-1,
        onScreen:rect.left>=-1&&rect.right<=innerWidth+1&&rect.top>=-1&&rect.bottom<=innerHeight+1};
    })`);
    await until(`${label}: decoded ${source} video`, async () => {
      const result = await tiles();
      return source === 'camera' ? result.length >= 2 && result.some(t => t.name === 'You') : result.length > 0;
    });
    const result = await tiles();
    if (framingCaptures) {
      await mkdir(framingCaptures, { recursive: true });
      const name = `${callerDevice}-${recipientDevice}-${label}-${ownDevice}`.replace(/[^a-z0-9-]+/gi, '-');
      const screenshot = await tab.call('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(framingCaptures, `${name}.png`), Buffer.from(screenshot.data, 'base64'));
    }
    for (const tile of result) {
      assert.equal(tile.fit, 'contain', `${label}: ${tile.name} must display the complete frame (${JSON.stringify(tile)})`);
      assert(tile.inside && tile.withinStage && tile.onScreen && tile.height > 0, `${label}: tile fits viewport ${JSON.stringify(tile)}`);
      assert(tile.captionFits, `${label}: caption covers video ${JSON.stringify(tile)}`);
      if (source === 'camera') {
        const device = devices[tile.name === 'You' ? ownDevice : otherDevice];
        const expected = device.cameraWidth / device.cameraHeight;
        assert(Math.abs(tile.w / tile.h - expected) < 0.08, `${label}: camera orientation ${JSON.stringify(tile)}`);
      }
    }
    console.log(`PASS ${label}: ${result.map(t => `${t.name} ${t.w}x${t.h} in ${Math.round(t.width)}x${Math.round(t.height)} (${t.fit})`).join('; ')}`);
  }

  async function verifyPair(label, source = 'camera') {
    await verifyFraming(caller, callerDevice, recipientDevice, `${label}: caller (${callerDevice})`, source);
    await verifyFraming(recipient, recipientDevice, callerDevice, `${label}: recipient (${recipientDevice})`, source);
  }

  async function confirmExit(tab, label) {
    await until('exit confirmation dialog', () => tab.evaluate('!!document.querySelector(".meeting-exit-dialog")'));
    await tab.evaluate(`Array.from(document.querySelectorAll('.meeting-exit-dialog button')).find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`, true);
  }

  async function prepareDisplay(tab, label) {
    // The picker is simulated, and LiveKit publishes and decodes the resulting
    // animated screen track over WebRTC on every receiver.
    await tab.evaluate(`navigator.mediaDevices.getDisplayMedia=async()=>{
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;
      const ctx=canvas.getContext('2d');let frame=0;
      const draw=()=>{ctx.fillStyle='blue';ctx.fillRect(0,0,640,480);ctx.fillStyle='white';ctx.font='32px sans-serif';ctx.fillText(${JSON.stringify(label)}+' '+frame++,20,50);};
      draw();const timer=setInterval(draw,40);const stream=canvas.captureStream(25);
      const track=stream.getVideoTracks()[0];const stop=track.stop.bind(track);track.stop=()=>{clearInterval(timer);stop()};return stream;}`);
  }

  async function openGuest(meetingPath, occurrenceId) {
    const invite = await caller.api(`${meetingPath}/guest-links`, 'POST', { occurrenceId, maxUses: 1 });
    const { browserContextId } = await root('Target.createBrowserContext');
    const guest = await page(browserContextId, `${base}/#/meet?invite=${encodeURIComponent(invite.token)}`);
    await until('guest entry form', () => guest.evaluate('!!document.querySelector("#guest-name")'));
    await guest.evaluate(`const input=document.querySelector('#guest-name');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Screen share guest');
      input.dispatchEvent(new Event('input',{bubbles:true}));`);
    await guest.click('Continue to the lobby');
    await until('guest waiting in lobby', () => guest.evaluate('!!document.querySelector(".guest-meeting-lobby")'));
    const session = await guest.api('/meeting-guest/session');
    const { id, version } = session.guest;
    assert.equal(session.guest.state, 'waiting');
    assert.equal(await guest.evaluate('!!document.querySelector(".guest-meeting-call")'), false);
    await caller.api(`${meetingPath}/guests/${id}/admit`, 'POST', { expectedVersion: version });
    await until('guest connects automatically after admission', () => guest.evaluate('!!document.querySelector(".guest-connection-state[data-connected=true]")'));
    assert.equal(await guest.evaluate('!!document.querySelector(\'.connect-guest-tile[data-local="true"][data-source="camera"] video\')'), false);
    console.log('PASS admitted guest enters the media room automatically with camera off');
    return { guest, id };
  }

  const memberDisplay = '.connect-call-tile-stage[data-source="screen_share"] video';
  const guestDisplay = '.guest-share-stage [data-source="screen_share"] video';
  async function verifyMovingShare(viewer, selector, label) {
    await until(`${label}: moving screen frames on stage`, () => viewer.evaluate(`(() => {
      const video = document.querySelector(${JSON.stringify(selector)});
      if (!video || video.videoWidth !== 640 || video.videoHeight !== 480 || video.currentTime <= 0 || video.paused) return false;
      const rect = video.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(video).objectFit === 'contain'
        && rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= innerHeight + 1
        && !video.closest('figure')?.querySelector('.connect-call-reception-note');
    })()`));
    if (framingCaptures) {
      await mkdir(framingCaptures, { recursive: true });
      const screenshot = await viewer.call('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(framingCaptures, `${label.replace(/[^a-z0-9-]+/gi, '-')}.png`), Buffer.from(screenshot.data, 'base64'));
    }
    console.log(`PASS ${label}`);
  }
  for (const tab of [caller, recipient]) {
    await tab.evaluate(`Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});document.dispatchEvent(new Event('visibilitychange'));`);
  }
  const company = caller.session.companies[0].id;
  assert(recipient.session.companies.some((c) => c.id === company), 'Demo member belongs to caller company');
  const rootPath = `/companies/${company}`;
  const room = await caller.api(`${rootPath}/conversations`, 'POST', { kind: 'dm', participantIds: [recipient.session.user.id] });
  for (const call of (await caller.api(`${rootPath}/conversations/${room.id}/calls`)).calls) {
    if (call.state === 'active') await caller.api(`${rootPath}/calls/${call.id}/end`, 'POST', { expectedVersion: call.version });
  }
  await caller.call('Page.navigate', { url: `${base}/#connect?conversation=${encodeURIComponent(room.id)}` });
  await root('Target.activateTarget', { targetId: caller.targetId });
  await caller.evaluate(`Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});document.dispatchEvent(new Event('visibilitychange'));`);
  await until('video call control in direct conversation', () => caller.has('Video call'));
  if (framing) await prepareCamera(caller, callerDevice);
  await caller.click('Video call');
  await until('caller opens media room', () => caller.evaluate('!!document.querySelector(".connect-call-screen")'));
  console.log('Caller opened media room');
  await root('Target.activateTarget', { targetId: recipient.targetId });
  await recipient.evaluate(`document.dispatchEvent(new Event('visibilitychange'));`);
  await until('incoming video invitation', () => recipient.evaluate('!!document.querySelector(".connect-incoming-call")'));
  if (framing) await prepareCamera(recipient, recipientDevice);
  await recipient.evaluate(`(()=>{const b=[...document.querySelectorAll('.connect-incoming-call button')].find(x=>/answer/i.test(x.getAttribute('aria-label')||x.textContent));if(!b)throw Error('Answer unavailable');b.click()})()`);
  const calls = await caller.api(`${rootPath}/conversations/${room.id}/calls`);
  const active = calls.calls.find((item) => item.state === 'active');
  assert(active, 'Created active call');
  const snapshot = () => caller.api(`${rootPath}/calls/${active.id}`);
  const mediaActive = async () => {
    const result = await snapshot();
    return result.call.state === 'active' && result.participants.filter((p) => p.state === 'media_active').length === 2;
  };
  await until('both WebRTC participants reach media_active', mediaActive);
  await until('caller receives remote video', () => caller.evaluate('[...document.querySelectorAll(".connect-call-screen video")].some(v=>!v.muted&&v.videoWidth>0) || [...document.querySelectorAll(".connect-call-screen video")].filter(v=>v.videoWidth>0).length>=2'));
  console.log('PASS direct video call: real provider media and remote video');
  if (framing) {
    await verifyPair('Direct call');
    for (const [tab, device, other] of [[caller, callerDevice, recipientDevice], [recipient, recipientDevice, callerDevice]]) {
      if (device !== 'mobile') continue;
      await setViewport(tab, device, true);
      await verifyFraming(tab, device, other, `Direct call: ${tab === caller ? 'caller' : 'recipient'} phone rotated`);
      await setViewport(tab, device);
    }
  }

  const presentation = await page(caller.context);
  await presentation.evaluate(`document.title='Background regression presentation';document.body.innerHTML='<h1>Fictional presentation</h1>'`);
  async function visibility(tab, hidden) {
    await tab.evaluate(`delete document.visibilityState`);
    if (hidden) await root('Target.activateTarget', { targetId: presentation.targetId });
    else await root('Target.activateTarget', { targetId: tab.targetId });
    const desired = hidden ? 'hidden' : 'visible';
    await sleep(500);
    const observed = await tab.evaluate('document.visibilityState');
    if (observed !== desired) {
      // Headless browsers may keep each target visible. Exercise the real
      // application handler with the precise browser lifecycle event instead.
      await tab.evaluate(`Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>${JSON.stringify(desired)}});document.dispatchEvent(new Event('visibilitychange'));`);
      return 'visibilitychange fixture';
    }
    await tab.evaluate(`document.dispatchEvent(new Event('visibilitychange'));`);
    return 'browser tab state + lifecycle event';
  }
  const backgroundMethod = await visibility(caller, true);
  if (expectedDrop) {
    await until('baseline hidden call unmounted', () => caller.evaluate('!document.querySelector(".connect-call-screen")'));
    await until('baseline reports left', async () => (await snapshot()).participants.some((p) => p.userId === caller.session.user.id && p.state === 'left'));
    console.log(`PASS reproduced background disconnect (${backgroundMethod})`);
  } else {
    await sleep(2500);
    assert.equal(await mediaActive(), true, 'Backgrounding must not leave the call');
    assert.equal(await caller.evaluate('!!document.querySelector(".connect-call-screen")'), true, 'Room survives chat privacy reset');
    assert.equal(await caller.evaluate('!document.querySelector(".connect-composer")'), true, 'Private chat is cleared while hidden');
    await visibility(caller, false);
    await until('room still active after foreground return', mediaActive);
    console.log(`PASS active media survives background and return (${backgroundMethod})`);

    if (syntheticDisplay) await prepareDisplay(caller, 'Fictional share');
    await caller.click('Share screen');
    await until('screen share published', () => caller.has('Stop sharing'));
    await until('recipient sees screen video', () => recipient.evaluate(`[...document.querySelectorAll('.connect-call-screen figure[aria-label$="screen"] video')].some(v=>v.videoWidth>0)`));
    if (framing) await verifyPair('Direct call screen share', 'screen_share');
    await visibility(caller, true);
    await sleep(2500);
    assert.equal(await mediaActive(), true, 'Presenting another app must not terminate the call');
    assert.equal(await caller.has('Stop sharing'), true, 'Share track remains published while hidden');
    await visibility(caller, false);
    await caller.click('Stop sharing');
    await until('share stops without ending call', async () => (await caller.has('Share screen')) && mediaActive());
    console.log(`PASS screen sharing, background switch and stop (${syntheticDisplay ? 'controlled display track' : 'browser display picker'})`);
    await caller.click('End call for everyone');
    await confirmExit(caller, 'End call');
    await until('explicit hang-up terminates call', async () => (await snapshot()).call.state !== 'active');

    if (process.argv.includes('--meeting')) {
      await until('direct-call rooms closed', async () => !await caller.evaluate('!!document.querySelector(".connect-call-screen")') && !await recipient.evaluate('!!document.querySelector(".connect-call-screen")'));
      const title = `Background review ${Date.now()}`;
      const meeting = await caller.api(`${rootPath}/meetings`, 'POST', {
        conversationId: room.id, retryKey: `background-${Date.now()}`, title, kind: 'instant',
        timeZone: 'UTC', durationMinutes: 30, inviteeIds: [recipient.session.user.id], callKind: 'video',
      });
      assert(meeting.callId, 'Instant meeting call ID');
      for (const tab of [caller, recipient]) {
        await tab.call('Page.navigate', { url: `${base}/#connect?conversation=${encodeURIComponent(room.id)}` });
        await tab.evaluate(`Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});document.dispatchEvent(new Event('visibilitychange'));`);
        await until('meeting invitation in chat', () => tab.evaluate(`Array.from(document.querySelectorAll('.connect-meeting-invitation')).some(e=>e.querySelector('strong')?.textContent===${JSON.stringify(title)}&&!!Array.from(e.querySelectorAll('button')).find(b=>b.textContent.trim()==='Join meeting'&&!b.disabled))`));
        if (framing) await prepareCamera(tab, tab === caller ? callerDevice : recipientDevice);
        await tab.evaluate(`(()=>{const card=Array.from(document.querySelectorAll('.connect-meeting-invitation')).find(e=>e.querySelector('strong')?.textContent===${JSON.stringify(title)});Array.from(card.querySelectorAll('button')).find(b=>b.textContent.trim()==='Join meeting').click()})()`, true);
        await until('meeting prejoin ready', () => tab.evaluate(`Array.from(document.querySelectorAll('.meeting-prejoin button')).some(b=>['Join now','Join meeting'].includes(b.textContent.trim())&&!b.disabled)`));
        await tab.evaluate(`Array.from(document.querySelectorAll('.meeting-prejoin button')).find(b=>['Join now','Join meeting'].includes(b.textContent.trim())&&!b.disabled).click()`, true);
        await until('meeting media room opens', () => tab.evaluate('!!document.querySelector(".connect-call-screen")'));
      }
      const meetingSnapshot = () => caller.api(`${rootPath}/calls/${meeting.callId}`);
      const meetingMediaActive = async () => {
        const result = await meetingSnapshot();
        return result.call.state === 'active' && result.participants.filter((p) => p.state === 'media_active').length === 2;
      };
      await until('two real meeting participants', meetingMediaActive);
      if (framing) {
        await verifyPair('Meeting speaker view');
        for (const [tab, device, other] of [[caller, callerDevice, recipientDevice], [recipient, recipientDevice, callerDevice]]) {
          if (device !== 'mobile') continue;
          await setViewport(tab, device, true);
          await verifyFraming(tab, device, other, `Meeting speaker: ${tab === caller ? 'caller' : 'recipient'} phone rotated`);
          await setViewport(tab, device);
        }
        for (const tab of [caller, recipient]) await tab.click('Gallery view');
        await verifyPair('Meeting gallery view');
        for (const [tab, device, other] of [[caller, callerDevice, recipientDevice], [recipient, recipientDevice, callerDevice]]) {
          if (device !== 'mobile') continue;
          await setViewport(tab, device, true);
          await verifyFraming(tab, device, other, `Meeting gallery: ${tab === caller ? 'caller' : 'recipient'} phone rotated`);
          await setViewport(tab, device);
        }
        for (const tab of [caller, recipient]) await tab.click('Speaker view');
      }
      await visibility(caller, true);
      await sleep(2500);
      assert.equal(await meetingMediaActive(), true, 'Meeting remains active while app clears hidden chat');
      assert.equal(await caller.evaluate('!!document.querySelector(".connect-call-screen") && !document.querySelector(".connect-composer")'), true, 'Meeting room survives private view cleanup');
      await visibility(caller, false);
      const meetingPath = `${rootPath}/meetings/${meeting.id}`;
      const occurrenceId = meeting.occurrences[0].id;
      const guestEntry = guestSharing ? await openGuest(meetingPath, occurrenceId) : undefined;
      if (syntheticDisplay) await prepareDisplay(caller, 'Host screen');
      await caller.click('Share screen');
      await until('meeting screen published', () => caller.has('Stop sharing'));
      await until('remote meeting screen received', () => recipient.evaluate(`[...document.querySelectorAll('.connect-call-screen figure[aria-label$="screen"] video')].some(v=>v.videoWidth>0)`));
      if (framing) await verifyPair('Meeting screen share', 'screen_share');
      if (guestEntry) {
        await setViewport(guestEntry.guest, 'mobile');
        await verifyMovingShare(guestEntry.guest, guestDisplay, 'Guest receives host screen on a narrow viewport');
        await setViewport(guestEntry.guest, 'desktop');
      }
      await visibility(caller, true);
      await sleep(2500);
      assert.equal(await meetingMediaActive(), true, 'Meeting media survives background sharing');
      assert.equal(await caller.has('Stop sharing'), true, 'Meeting share remains published');
      await visibility(caller, false);
      await caller.click('Stop sharing');
      await until('meeting share ends without disconnection', async () => (await caller.has('Share screen')) && meetingMediaActive());
      if (guestEntry) {
        const { guest, id } = guestEntry;
        await until('guest returns to camera gallery after host share', () => guest.evaluate('!!document.querySelector(".guest-video-grid video") && !document.querySelector(".guest-share-stage")'));
        await caller.click('Gallery view');
        await caller.click('Pin You');
        const verifyPublisher = async (publisher, label, viewers) => {
          await prepareDisplay(publisher, label);
          await publisher.click('Share screen');
          await until(`${label} is publishing`, () => publisher.has('Stop sharing'));
          for (const [viewer, selector, name] of viewers) await verifyMovingShare(viewer, selector, `${name} receives ${label}`);
        };
        await verifyPublisher(recipient, 'Attendee screen', [[caller, memberDisplay, 'Host'], [guest, guestDisplay, 'Guest']]);
        await recipient.click('Stop sharing');
        await until('attendee screen disappears from the guest stage', () => guest.evaluate('!document.querySelector(".guest-share-stage")'));
        await until('host gallery and camera pin return', () => caller.evaluate(`!![...document.querySelectorAll('button[aria-pressed=true]')].find(b=>b.textContent.trim()==='Gallery view') && !!document.querySelector('button[aria-label="Unpin You"]')`));
        const guestViewers = [[caller, memberDisplay, 'Host'], [recipient, memberDisplay, 'Attendee']];
        await verifyPublisher(guest, 'Guest screen', guestViewers);
        const moderate = (action) => caller.api(`${meetingPath}/occurrences/${occurrenceId}/moderation`, 'POST', { action, targetKind: 'guest', targetId: id });
        await moderate('stop_share');
        await until('moderator restriction stops guest sharing', async () => !(await guest.has('Share screen')) && !(await guest.has('Stop sharing')) && await caller.evaluate(`!document.querySelector(${JSON.stringify(memberDisplay)})`));
        await moderate('allow_share');
        await until('guest can share again after moderator restores permission', () => guest.has('Share screen'));
        await verifyPublisher(guest, 'Restored guest screen', guestViewers);
        await guest.click('Stop sharing');
        await until('guest stops sharing and member media stays connected', async () => (await guest.has('Share screen')) && (await meetingMediaActive()));
        console.log('PASS host, attendee and admitted guest screen sharing and moderation over real WebRTC');
      }
      await caller.click('End meeting for everyone');
      await confirmExit(caller, 'End for everyone');
      await until('meeting explicit end', async () => (await meetingSnapshot()).call.state !== 'active');
      console.log(`PASS meeting via chat invitation: background, share, background while presenting and explicit end (${syntheticDisplay ? 'controlled display track' : 'browser display picker'})`);
    }
  }
} finally {
  for (const connection of connections) connection.close();
  const exited = new Promise((resolve) => browser.once('exit', resolve));
  browser.kill();
  await exited;
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
}
