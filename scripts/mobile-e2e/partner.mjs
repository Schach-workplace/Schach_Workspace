// The other person of a call or a meeting: a Chrome on this computer with a pretend camera and microphone.
//   node scripts/mobile-e2e/partner.mjs ceo answer wait:20 mic:off wait:5 mic:on hangup
//   node scripts/mobile-e2e/partner.mjs manager open:<chat ID> join wait:60 leave
// The first word is a person of the test data (the part before @schach.demo). Then the steps, one after the other:
//   rings                 waits until a call rings here (rings:400 waits up to 400 seconds)
//   answer, decline       waits for a call and takes or declines it (answer:90 waits up to 90 seconds)
//   open:<chat ID>        opens a chat          page:<address after #/>  opens another page
//   meet:<title>          joins the meeting with this title, from the page Meetings (first the next one)
//   hand                  raises or lowers the hand in a meeting
//   write:<text>          writes into the chat of a meeting that is open on the right
//   join                  joins the running call of the open chat
//   phone:<name>          waits until this person is in the meeting too (up to 10 minutes)
//   screen:on|off         waits until another person shares a screen, or stopped
//   react:<name>=<seconds>  sends a reaction again and again (default 60 seconds), after click:More~meeting~tools and item:Raise~hand~and~polls
//   vote:<answer>         answers the poll of a meeting as soon as it is there
//   when:<name>           clicks a button as soon as it is there (up to 10 minutes)
//   await:<text>          waits for a text (up to 10 minutes)
//   has:<button>          waits until a button exists, also one inside the closed "More" (up to 10 minutes)
//   mic:on|off cam:on|off present:on|off        the buttons of the call
//   hangup                ends or leaves the call
//   click:<name>          a button by its name  see:<text>  waits for a text      gone:<text>  waits until it is away
//   item:<name>           an entry of the open menu
//   wait:<seconds>        does nothing          shot:<name>  a picture into data/mobile-e2e/partner
// A guest without an account: the first word is "guest", then
//   knock:<name>          opens the working guest link of the test data and asks to join
//   again                 asks once more after a refusal
//   visit:<link>          opens a guest link and does nothing more   ask:<name>  types the name there and asks to join
//   locked:<name>         a guest asks, finds the meeting locked, and asks until it waits for an answer
//   until:<button>=<text> presses a button every 10 seconds until a text is there (up to 10 minutes)
// Only the test server on this computer. Needs Chrome, and the package playwright-core (or its folder in QA_PLAYWRIGHT).
// Exit codes: 0 all steps done, 1 a step failed (with a picture), 2 wrong use.
import { mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { SERVER_URL } from "./guard.mjs";
import { demoPassword, FOLDER, readJson } from "./seed/store.mjs";
import fs from "node:fs";
import { tmpdir } from "node:os";

/**
 * The beep of the browser is too short to count as speaking. This sound has syllables, as a voice has, and a pause of
 * 1.5 seconds in every five: the media server tells only changes, so nobody who comes later hears of a voice that never stops.
 */
function talkFile() {
  const file = path.join(tmpdir(), "workplace-e2e-talk-2.wav");
  if (fs.existsSync(file)) return file;
  const rate = 48000;
  const count = rate * 10;
  const data = Buffer.alloc(44 + count * 2);
  data.write("RIFF", 0); data.writeUInt32LE(36 + count * 2, 4); data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write("data", 36); data.writeUInt32LE(count * 2, 40);
  let phase = 0;
  for (let at = 0; at < count; at++) {
    const time = at / rate;
    phase += (2 * Math.PI * (140 + 25 * Math.sin(2 * Math.PI * 0.7 * time))) / rate;
    let wave = 0;
    for (let tone = 1; tone <= 14; tone++) wave += Math.sin(phase * tone) / tone;
    const syllable = time % 5 < 3.5 ? 0.25 + 0.75 * Math.sin(Math.PI * 4 * time) ** 2 : 0;
    data.writeInt16LE(Math.round(9000 * wave * syllable), 44 + at * 2);
  }
  fs.writeFileSync(file, data);
  return file;
}

const [who, ...steps] = process.argv.slice(2);
if (!/^[a-z]+$/.test(who ?? "") || !steps.length) {
  console.error("Use: partner.mjs <person> <step> …");
  process.exit(2);
}

function browserPackage() {
  const cache = path.join(process.env.LOCALAPPDATA ?? "", "npm-cache", "_npx");
  const found = () => readdirSync(cache).map((name) => path.join(cache, name, "node_modules", "playwright-core"));
  const require = createRequire(import.meta.url);
  for (const place of [process.env.QA_PLAYWRIGHT, "playwright-core", ...found()]) {
    try {
      if (place) return require(place);
    } catch {
      // The next place
    }
  }
  throw new Error("playwright-core was not found. Set QA_PLAYWRIGHT to its folder.");
}

const say = (...words) => console.log(new Date().toLocaleTimeString("en-GB"), who, ...words);
const { chromium } = browserPackage();
const browser = await chromium.launch({
  channel: "chrome",
  headless: process.env.PARTNER_SHOW !== "yes",
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${talkFile()}`, "--auto-select-desktop-capture-source=Entire screen", "--autoplay-policy=no-user-gesture-required"],
});
const context = await browser.newContext({ baseURL: SERVER_URL, viewport: { width: 1280, height: 800 }, permissions: ["camera", "microphone", "notifications"] });
const page = await context.newPage();
page.setDefaultTimeout(20_000);
// A failure inside the server is told with its address, because the log of the server does not say it
page.on("response", (response) => {
  if (response.status() >= 500) console.log(new Date().toLocaleTimeString("en-GB"), who, `SERVER ${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`);
});

const button = (name) => page.getByRole("button", { name }).first();
// One button for on and off. It tells its state, so a step never turns the wrong way.
const toggle = (name) => async (state) => {
  const one = button(name);
  await one.waitFor();
  // "Mic on, turn off" says its state in words
  const isOn = (await one.getAttribute("aria-pressed")) === "true" || /^(mic|video) on/i.test((await one.textContent()) ?? "");
  if (isOn !== (state !== "off")) await one.click();
};
const inCall = () => page.getByRole("group", { name: "In-call controls" }).waitFor({ timeout: 40_000 });

const DO = {
  answer: async (seconds = "120") => {
    await page.locator(".connect-incoming-answer").click({ timeout: seconds * 1000 });
    await inCall();
  },
  decline: async (seconds = "120") => page.locator(".connect-incoming-decline").click({ timeout: seconds * 1000 }),
  open: async (id) => {
    await page.goto(`/#/connect?conversation=${encodeURIComponent(id)}`);
    await page.reload();
  },
  page: async (address) => {
    await page.goto(`/#/${address}`);
    await page.reload();
  },
  join: async () => {
    await button(/^join/i).click({ timeout: 120_000 });
    await inCall();
  },
  meet: async (title) => {
    await page.goto("/#/meetings");
    await page.reload();
    await button(new RegExp(`^(join|start) .*${title}`, "i")).click();
    // The check of microphone and camera comes first. Its button has the same name or "Join now" or "Ask to join"
    await page.getByRole("button", { name: /^(join now|join meeting|ask to join)$/i }).last().click();
    // Somebody who was cut off a moment ago still has a place on the "other device"
    await button(/^move here$/i).click({ timeout: 4000 }).catch(() => {});
    // Not inside yet when the host must let this person in
  },
  inside: async (seconds = "120") => button(/^leave meeting$/i).waitFor({ timeout: seconds * 1000 }),
  hand: async () => {
    if (!(await button(/^(raise|lower) hand/i).isVisible())) {
      await button(/^more meeting tools/i).click();
      await button(/^raise hand and polls/i).click();
    }
    await button(/^(raise|lower) hand/i).click();
  },
  write: async (text) => {
    const box = page.getByRole("textbox", { name: /message/i }).last();
    if (!(await box.isVisible())) await button(/^(meeting chat|chat)$/i).click();
    await box.fill(text);
    await box.press("Enter");
  },
  // "knock:Name=one" takes the link of the one to one meeting that the runner made
  knock: async (words) => {
    const [name, link = "works"] = words.split("=");
    await page.goto("/" + readJson("guest-links.json")[link].split("/").slice(3).join("/"));
    await page.getByRole("textbox", { name: /name/i }).fill(name);
    await button(/^ask to join$/i).click();
  },
  visit: async (link) => page.goto("/" + readJson("guest-links.json")[link].split("/").slice(3).join("/")),
  ask: async (name) => {
    await page.getByRole("textbox", { name: /name/i }).first().fill(name, { timeout: 600_000 });
    await button(/^ask to join$/i).click();
  },
  until: async (words) => {
    const [name, text] = words.split("=");
    const there = page.getByText(new RegExp(text, "i")).first();
    for (let turn = 0; turn < 60; turn++) {
      if (await there.isVisible()) return;
      await button(new RegExp(name, "i")).click({ timeout: 5000 }).catch(() => {});
      await there.waitFor({ timeout: 10_000 }).catch(() => {});
    }
    throw new Error(`"${text}" never came`);
  },
  // The page of a guest changes by itself: it can say "locked" before the guest has asked, or only after it
  locked: async (name) => {
    let seen = false;
    let shown = 0;
    for (let turn = 0; turn < 150; turn++) {
      if (await page.getByText(/waiting for/i).first().isVisible()) {
        if (!seen) throw new Error("the meeting was never locked for this guest");
        return;
      }
      const ask = button(/^ask to join$/i);
      if (await button(/^try again$/i).isVisible()) {
        seen = true;
        await button(/^try again$/i).click().catch(() => {});
      } else if (await ask.isVisible()) {
        shown ||= Date.now();
        // Time for the phone to lock the meeting first
        if (seen || Date.now() - shown > 45_000) {
          await page.getByRole("textbox", { name: /name/i }).first().fill(name).catch(() => {});
          await ask.click().catch(() => {});
        }
      }
      await page.waitForTimeout(4000);
    }
    throw new Error("the guest never waited");
  },
  // again:25 waits so long after the no: a host who takes the no back needs that time
  again: async (seconds = "0") => {
    const ask = button(/^ask again|^ask to join/i);
    for (;;) {
      await ask.waitFor({ timeout: 600_000 });
      await page.waitForTimeout(seconds * 1000);
      if (await ask.isVisible()) return ask.click();
    }
  },
  mic: toggle(/^(microphone$|mic (on|off))/i),
  cam: toggle(/^(camera|turn on video|video)$|^video (on|off)/i),
  present: toggle(/(share|present|stop sharing).*screen|^present$|^stop (sharing|presenting)/i),
  hangup: async () => {
    await button(/^(end call|leave|hang up)/i).click();
    // The website asks once more: "End call?"
    const sure = page.getByRole("dialog").getByRole("button", { name: /^(end call|end for everyone|leave call)$/i });
    await sure.click({ timeout: 5000 }).catch(() => {});
    await page.getByRole("group", { name: "In-call controls" }).waitFor({ state: "hidden", timeout: 15_000 });
  },
  // The call rings here. With "wait" before "answer" it rings for some seconds
  rings: async (seconds = "120") => page.locator(".connect-incoming-answer").waitFor({ timeout: seconds * 1000 }),
  click: async (name) => button(new RegExp(name, "i")).click(),
  item: async (name) => page.getByRole("menuitem", { name: new RegExp(name, "i") }).or(button(new RegExp(name, "i"))).first().click(),
  // The phone needs some minutes until it is there
  when: async (name) => page.getByRole("button", { name: new RegExp(name, "i") }).first().click({ timeout: 600_000 }),
  has: async (name) => page.locator("button", { hasText: new RegExp(name, "i") }).first().waitFor({ state: "attached", timeout: 600_000 }),
  await: async (text) => page.getByText(new RegExp(text, "i")).first().waitFor({ timeout: 600_000 }),
  phone: async (name) => button(new RegExp(`^pin ${name}`, "i")).waitFor({ timeout: 600_000 }),
  screen: async (state) => button(/^pin (?!your).*screen$/i).waitFor({ state: state === "off" ? "hidden" : "visible", timeout: 600_000 }),
  // A reaction stays for 4 seconds only: send it again and again, so that the other person can see it
  react: async (words) => {
    const [name, seconds = "60"] = words.split("=");
    const until = Date.now() + seconds * 1000;
    while (Date.now() < until) {
      await button(new RegExp(`^react: ${name}`, "i")).click();
      await page.waitForTimeout(2500);
    }
  },
  vote: async (answer) => page.getByRole("radio", { name: new RegExp(`^${answer}`, "i") }).first().click({ timeout: 600_000 }),
  see: async (text) => page.getByText(new RegExp(text, "i")).first().waitFor({ timeout: 90_000 }),
  gone: async (text) => page.getByText(new RegExp(text, "i")).first().waitFor({ state: "hidden", timeout: 90_000 }),
  wait: async (seconds) => page.waitForTimeout(seconds * 1000),
  shot: async (name) => {
    mkdirSync(path.join(FOLDER, "partner"), { recursive: true });
    await page.screenshot({ path: path.join(FOLDER, "partner", `${name}.png`) });
  },
  buttons: async () => say((await page.getByRole("button").evaluateAll((all) => all.filter((one) => one.offsetParent).map((one) => `${one.getAttribute("aria-label") || one.innerText.trim()}${one.getAttribute("aria-pressed") === "true" ? " (on)" : ""}`))).join(" | ")),
};

let result = 0;
try {
  // A guest has no account
  const answer = who === "guest" ? null : await context.request.post("/api/auth/login", { data: { email: `${who}@schach.demo`, password: demoPassword() }, headers: { Origin: SERVER_URL } });
  if (answer && !answer.ok()) throw new Error(`the sign-in was refused (${answer.status()})`);
  if (answer) {
    await page.goto("/");
    await page.waitForLoadState("networkidle").catch(() => {});
    say("is signed in");
  }
  for (const step of steps) {
    const [name, ...rest] = step.split(":");
    if (!DO[name]) throw new Error(`unknown step ${name}`);
    await DO[name](...(rest.length ? [rest.join(":")] : []));
    say("done:", step);
  }
} catch (error) {
  result = 1;
  say("FAILED:", String(error.message).split("\n")[0]);
  await DO.shot(`failed-${who}`).catch(() => {});
}
await browser.close();
process.exit(result);
