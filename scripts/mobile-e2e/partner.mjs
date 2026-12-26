// The other person of a call or a meeting: a Chrome on this computer with a pretend camera and microphone.
//   node scripts/mobile-e2e/partner.mjs ceo answer wait:20 mic:off wait:5 mic:on hangup
//   node scripts/mobile-e2e/partner.mjs manager open:<chat ID> join wait:60 leave
// The first word is a person of the test data (the part before @schach.demo). Then the steps, one after the other:
//   rings                 waits until a call rings here (rings:400 waits up to 400 seconds)
//   answer, decline       waits for a call and takes or declines it (answer:90 waits up to 90 seconds)
//   open:<chat ID>        opens a chat          page:<address after #/>  opens another page
//   join                  joins the running call of the open chat
//   mic:on|off cam:on|off present:on|off        the buttons of the call
//   hangup                ends or leaves the call
//   click:<name>          a button by its name  see:<text>  waits for a text      gone:<text>  waits until it is away
//   wait:<seconds>        does nothing          shot:<name>  a picture into data/mobile-e2e/partner
// Only the test server on this computer. Needs Chrome, and the package playwright-core (or its folder in QA_PLAYWRIGHT).
// Exit codes: 0 all steps done, 1 a step failed (with a picture), 2 wrong use.
import { mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { SERVER_URL } from "./guard.mjs";
import { demoPassword, FOLDER } from "./seed/store.mjs";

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
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--auto-select-desktop-capture-source=Entire screen", "--autoplay-policy=no-user-gesture-required"],
});
const context = await browser.newContext({ baseURL: SERVER_URL, viewport: { width: 1280, height: 800 }, permissions: ["camera", "microphone", "notifications"] });
const page = await context.newPage();
page.setDefaultTimeout(20_000);

const button = (name) => page.getByRole("button", { name }).first();
// One button for on and off. It tells its state, so a step never turns the wrong way.
const toggle = (name) => async (state) => {
  const one = button(name);
  await one.waitFor();
  if (((await one.getAttribute("aria-pressed")) === "true") !== (state !== "off")) await one.click();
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
  mic: toggle(/^microphone$/i),
  cam: toggle(/^(camera|turn on video|video)$/i),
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
  const answer = await context.request.post("/api/auth/login", { data: { email: `${who}@schach.demo`, password: demoPassword() }, headers: { Origin: SERVER_URL } });
  if (!answer.ok()) throw new Error(`the sign-in was refused (${answer.status()})`);
  await page.goto("/");
  await page.waitForLoadState("networkidle").catch(() => {});
  say("is signed in");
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
