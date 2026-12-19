// Owned fictional demo only. Two browser contexts join real LiveKit media via the web UI.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.env.SCHACH_SMOKE_URL;
assert(base && ['127.0.0.1', 'localhost'].includes(new URL(base).hostname) && new URL(base).port !== '8080');
assert(process.argv.includes('--allow-demo-mutations'));
const browserPath = process.env.SCHACH_CHROMIUM || 'chromium';
const expectedDrop = process.argv.includes('--expect-drop');
const syntheticDisplay = process.argv.includes('--synthetic-display');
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

  async function identity(email) {
    const { browserContextId } = await root('Target.createBrowserContext');
    const tab = await page(browserContextId, base + '/#connect');
    await until('application document', () => tab.evaluate('!!document.querySelector("input[type=password]")'));
    const session = await tab.api('/auth/login', 'POST', { email, password: 'SchachDemo!2026' });
    await tab.call('Page.reload', { ignoreCache: true });
    await until('signed-in Connect', () => tab.evaluate('!!document.querySelector(".connect-layout")'));
    return { ...tab, session, context: browserContextId };
  }

  const caller = await identity('founder@schach.demo');
  const recipient = await identity('member@schach.demo');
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
  await caller.click('Video call');
  await until('caller opens media room', () => caller.evaluate('!!document.querySelector(".connect-call-screen")'));
  console.log('Caller opened media room');
  await root('Target.activateTarget', { targetId: recipient.targetId });
  await recipient.evaluate(`document.dispatchEvent(new Event('visibilitychange'));`);
  await until('incoming video invitation', () => recipient.evaluate('!!document.querySelector(".connect-incoming-call")'));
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

    if (syntheticDisplay) {
      // Use a controlled display track when headless Chromium cannot present a
      // real picker. LiveKit still transmits the screen-share source over WebRTC.
      await caller.evaluate(`navigator.mediaDevices.getDisplayMedia=async()=>{
        const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;
        const ctx=canvas.getContext('2d');let frame=0;
        const draw=()=>{ctx.fillStyle='blue';ctx.fillRect(0,0,640,480);ctx.fillStyle='white';ctx.font='32px sans-serif';ctx.fillText('Fictional share '+frame++,20,50);};
        draw();const timer=setInterval(draw,40);const stream=canvas.captureStream(25);
        const track=stream.getVideoTracks()[0];const stop=track.stop.bind(track);track.stop=()=>{clearInterval(timer);stop()};return stream;}`);
    }
    await caller.click('Share screen');
    await until('screen share published', () => caller.has('Stop sharing'));
    await until('recipient sees screen video', () => recipient.evaluate(`[...document.querySelectorAll('.connect-call-screen figure[aria-label$="screen"] video')].some(v=>v.videoWidth>0)`));
    await visibility(caller, true);
    await sleep(2500);
    assert.equal(await mediaActive(), true, 'Presenting another app must not terminate the call');
    assert.equal(await caller.has('Stop sharing'), true, 'Share track remains published while hidden');
    await visibility(caller, false);
    await caller.click('Stop sharing');
    await until('share stops without ending call', async () => (await caller.has('Share screen')) && mediaActive());
    console.log(`PASS screen sharing, background switch and stop (${syntheticDisplay ? 'controlled display track' : 'browser display picker'})`);
    await caller.click('End call for everyone');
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
      await visibility(caller, true);
      await sleep(2500);
      assert.equal(await meetingMediaActive(), true, 'Meeting remains active while app clears hidden chat');
      assert.equal(await caller.evaluate('!!document.querySelector(".connect-call-screen") && !document.querySelector(".connect-composer")'), true, 'Meeting room survives private view cleanup');
      await visibility(caller, false);
      await caller.click('Share screen');
      await until('meeting screen published', () => caller.has('Stop sharing'));
      await until('remote meeting screen received', () => recipient.evaluate(`[...document.querySelectorAll('.connect-call-screen figure[aria-label$="screen"] video')].some(v=>v.videoWidth>0)`));
      await visibility(caller, true);
      await sleep(2500);
      assert.equal(await meetingMediaActive(), true, 'Meeting media survives background sharing');
      assert.equal(await caller.has('Stop sharing'), true, 'Meeting share remains published');
      await visibility(caller, false);
      await caller.click('Stop sharing');
      await until('meeting share ends without disconnection', async () => (await caller.has('Share screen')) && meetingMediaActive());
      await caller.click('End meeting for everyone');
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
