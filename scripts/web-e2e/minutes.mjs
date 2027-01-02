// The minutes of a real meeting on the test server of this computer: two people speak on the website (each with a
// .wav file as microphone), others can join in the app. Then it waits for the minutes and shows them.
//   node scripts/web-e2e/minutes.mjs <first.wav> <second.wav> [seconds to talk, default 130] [more people, e.g. dev]
// The server needs the speech service and MINUTES_ENABLED. Pictures and the result: data/web-e2e/minutes-*.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";

const [first, second, seconds = "130", ...more] = process.argv.slice(2);
const SERVER = process.env.WEB_URL ?? "http://127.0.0.1:18080";
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(SERVER)) throw new Error("Only the test server on this computer.");
const folder = "data/web-e2e";
mkdirSync(folder, { recursive: true });
const password = readFileSync("README.md", "utf8").match(/SchachDemo![0-9]+/)[0];
const say = (...words) => console.log(new Date().toLocaleTimeString("en-GB"), ...words);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function playwright() {
  const require = createRequire(import.meta.url);
  const cache = path.join(process.env.LOCALAPPDATA ?? "", "npm-cache", "_npx");
  for (const place of [process.env.QA_PLAYWRIGHT, "playwright-core", ...readdirSync(cache).map((n) => path.join(cache, n, "node_modules", "playwright-core"))])
    try {
      if (place) return require(place);
    } catch {
      // The next place
    }
  throw new Error("playwright-core was not found.");
}
const open = [];
const pages = {};
async function person(name, voice) {
  const browser = await playwright().chromium.launch({
    channel: "chrome",
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${voice}`, "--autoplay-policy=no-user-gesture-required", "--mute-audio"],
  });
  open.push(browser);
  const context = await browser.newContext({ baseURL: SERVER, viewport: { width: 1280, height: 800 }, permissions: ["camera", "microphone"] });
  const answer = await context.request.post("/api/auth/login", { data: { email: `${name}@schach.demo`, password }, headers: { Origin: SERVER } });
  if (!answer.ok()) throw new Error(`the sign-in of ${name} was refused (${answer.status()})`);
  const page = await context.newPage();
  page.setDefaultTimeout(25_000);
  page.on("response", (r) => { if (r.status() >= 500) say(name, `SERVER ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  const api = async (method, where, data) => {
    const r = await context.request.fetch(`/api${where}`, { method, data, headers: { Origin: SERVER } });
    const text = await r.text();
    if (!r.ok()) throw new Error(`${method} ${where}: ${r.status()} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  pages[name] = page;
  return { name, page, api, picture: (what) => page.screenshot({ path: `${folder}/minutes-${name}-${what}.png` }) };
}

async function join({ name, page, picture }, title) {
  await page.goto("/#/meetings");
  await page.reload();
  await page.getByRole("searchbox", { name: "Find a meeting" }).fill(title);
  await page.getByRole("button", { name: new RegExp(`^(Start|Join) ${title}$`) }).click();
  await page.getByRole("button", { name: /^Join (now|meeting)$/ }).click();
  say(name, "is in the meeting");
  const notice = page.getByRole("alertdialog", { name: "This meeting is being written down" });
  await notice.waitFor({ timeout: 40_000 });
  await picture("notice");
  await notice.getByRole("button", { name: "OK", exact: true }).click();
  await page.getByRole("status", { name: /^Minutes on/ }).first().waitFor();
  await picture("sign");
  const off = page.getByRole("button", { name: /Mic off/ }).first();
  await sleep(3000);
  if (await off.isVisible().catch(() => false)) await off.click();
  await page.getByRole("button", { name: /Mic on/ }).first().waitFor();
  say(name, "saw the notice and the sign, and the microphone is on");
}

try {
  const [host, guest] = await Promise.all([person("founder", first), person("ceo", second)]);
  const session = await host.api("GET", "/auth/session").catch(() => host.api("GET", "/me"));
  const company = session.companies[0].id, root = `/companies/${company}`;
  const settings = await host.api("PUT", `${root}/caption-settings`, { minutesEnabled: true });
  say("minutes of the company:", settings.minutesEnabled);
  const people = (await host.api("GET", `${root}/bootstrap`)).people;
  const invited = ["ceo", ...more].map((n) => people.find((p) => p.email === `${n}@schach.demo`).id);
  const title = `Slab meeting ${new Date().toTimeString().slice(0, 5).replace(":", "")}`;
  const room = await host.api("POST", `${root}/conversations`, { kind: "group", title, public: false, participantIds: invited });
  const meeting = await host.api("POST", `${root}/meetings`, {
    title, retryKey: randomUUID(), kind: "one_time", timeZone: "UTC", localStart: new Date(Date.now() + 3 * 60_000).toISOString().slice(0, 16),
    durationMinutes: 30, reminderMinutes: -1, inviteeIds: invited, conversationId: room.id,
  });
  say("meeting:", title, "| takes minutes:", meeting.takeMinutes);
  await Promise.all([join(host, title), sleep(1500).then(() => join(guest, title))]);
  const list = await host.api("GET", `${root}/meetings/${meeting.id}`);
  const occurrence = list.occurrences.find((o) => o.id === meeting.occurrences[0].id);
  const call = occurrence.callIds?.at(-1) ?? occurrence.callId;
  writeFileSync(`${folder}/minutes-meeting.json`, JSON.stringify({ company, title, meeting: meeting.id, occurrence: occurrence.id, call, room: room.id }));
  say("call", call, "| people talk for", seconds, "seconds");
  const read = () => host.api("GET", `${root}/calls/${call}/minutes`);
  for (let left = Number(seconds); left > 0; left -= 30) { await sleep(Math.min(left, 30) * 1000); const m = await read(); say("state", m.state, "| waiting sentences", m.pending, "| gaps", m.gaps); }
  await host.picture("end");
  await host.api("GET", `${root}/calls/${call}`).then((c) => host.api("POST", `${root}/calls/${call}/end`, { expectedVersion: (c.call ?? c).version })).catch((e) => say("end by the route:", e.message));
  const over = Date.now();
  let state = "";
  while (Date.now() - over < 15 * 60_000) {
    const m = await read();
    const now = `${m.state} ${m.reason} | waiting ${m.pending}`;
    if (now !== state) say("after the meeting:", (state = now), `(${Math.round((Date.now() - over) / 1000)} s)`);
    if (["done", "ready", "failed", "none", "off", "unavailable"].includes(m.state)) {
      const result = { minutes: m, recaps: await host.api("GET", `${root}/calls/${call}/recaps`).catch((e) => e.message), transcript: await host.api("GET", `${root}/transcripts/${m.transcriptId}`).catch((e) => e.message) };
      writeFileSync(`${folder}/minutes-result.json`, JSON.stringify(result, null, 1));
      break;
    }
    await sleep(3000);
  }
  for (const one of [host, guest]) {
    const m = await one.api("GET", `${root}/calls/${call}/minutes`);
    const news = (await one.api("GET", `${root}/notifications`)).items.filter((n) => n.kind === "minutes_ready" && n.occurrenceId === occurrence.id);
    say(one.name, "state", m.state, "| summary", m.summary, "| can control", m.canControl, "| updates", news.length, news[0]?.title ?? "");
    await one.page.goto("/#/inbox");
    await one.page.reload();
    await one.page.getByRole("button", { name: `Open minutes: ${title}` }).first().click().catch((e) => say(one.name, "no update to open:", e.message.split("\n")[0]));
    await one.page.getByRole("heading", { name: "What was agreed" }).first().waitFor()
      .then(() => say(one.name, "one press opened the minutes")).catch((e) => say(one.name, "the minutes did not open:", e.message.split("\n")[0]));
    await sleep(2500);
    await one.picture("minutes");
  }
} catch (e) {
  say("STOPPED", e.stack.replace(/cookie:.*/gi, "cookie: (hidden)").slice(0, 600));
  for (const [name, page] of Object.entries(pages)) await page.screenshot({ path: `${folder}/minutes-${name}-stopped.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await Promise.all(open.map((b) => b.close()));
}
