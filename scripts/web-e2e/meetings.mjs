// Goes through the meetings of the website as a person does, with people of three departments and a guest:
// plan, repeat, start now, answer, edit, move, invite later, change the organizer, cancel, wait and reject, no internet.
// Every run makes its own meetings and cancels them. Only the test server on this computer.
//   node scripts/web-e2e/meetings.mjs [width] [scenario number …]     WEB_URL=http://127.0.0.1:5173 for the dev server
import { readFileSync, mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const [width = "1280", ...only] = process.argv.slice(2);
const SERVER = process.env.WEB_URL ?? "http://127.0.0.1:18080";
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(SERVER)) throw new Error("Only the test server on this computer.");
const folder = "data/web-e2e";
mkdirSync(folder, { recursive: true });
const password = readFileSync("README.md", "utf8").match(/SchachDemo![0-9]+/)[0];
const stamp = new Date().toTimeString().slice(0, 8).replaceAll(":", "");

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
const browser = await playwright().chromium.launch({ channel: "chrome", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
async function signIn(person) {
  const context = await browser.newContext({ baseURL: SERVER, viewport: { width: +width, height: 800 }, permissions: ["camera", "microphone", "clipboard-read", "clipboard-write"], timezoneId: "Asia/Kolkata", reducedMotion: "reduce" });
  if (person) {
    const answer = await context.request.post("/api/auth/login", { data: { email: `${person}@schach.demo`, password }, headers: { Origin: SERVER } });
    if (!answer.ok()) throw new Error(`the sign-in was refused (${answer.status()})`);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  return page;
}
const vikram = await signIn("vikram");
const dev = await signIn("dev");
const button = (on, name) => on.getByRole("button", { name }).first();
const dialog = (on) => on.getByRole("dialog").last();
const meetings = async (on) => { await on.goto("/#/meetings"); await on.reload(); await button(on, "New meeting").waitFor(); await on.waitForLoadState("networkidle").catch(() => {}); };
const row = (on, title) => on.getByRole("listitem").filter({ hasText: title }).first();
const see = (on, text) => on.getByText(text).first().waitFor();
const gone = (one) => one.waitFor({ state: "hidden" });
const details = async (on, title) => { await meetings(on); await button(on, new RegExp(`^Details, ${title}`)).click(); await row(on, title).getByText(/^People, /).waitFor(); };
const more = async (on, title, action) => { await button(on, `More for ${title}`).click(); await button(on, new RegExp(`^${action}`)).click(); };
const choose = async (on, ...names) => { for (const name of names) await dialog(on).getByRole("checkbox", { name: new RegExp(name) }).first().check(); };
const plan = async (title, people, extra = async () => {}, send = "Schedule meeting") => {
  await meetings(vikram);
  await button(vikram, "New meeting").click();
  await vikram.getByLabel("Title").fill(title);
  await choose(vikram, ...people);
  await extra();
  await button(vikram, send).click();
};
const once = `Slab check ${stamp}`, series = `Morning round ${stamp}`, now = `Quick look ${stamp}`, guests = `Client call ${stamp}`;
let renamed = `${once} level 9`;

const SCENARIOS = [
  ["plan a meeting with people of two other departments", async () => {
    await plan(once, ["Dev Kulkarni", "Kabir Patel"]);
    await gone(dialog(vikram));
    await row(vikram, once).waitFor();
  }],
  ["the invited person sees it and says yes", async () => {
    await meetings(dev);
    await button(row(dev, once), "Yes").click();
    await details(vikram, once);
    await row(vikram, once).getByText(/Dev Kulkarni/).first().waitFor();
    await row(vikram, once).getByText(/^(Yes|Coming|Accepted)/).first().waitFor();
  }],
  ["change the title", async () => {
    await details(vikram, once);
    await button(row(vikram, once), /^Edit meeting/).click();
    await dialog(vikram).getByLabel("Title").fill(renamed);
    await button(vikram, "Save changes").click();
    await gone(dialog(vikram));
    await row(vikram, renamed).waitFor();
  }],
  ["move it to another hour", async () => {
    await details(vikram, renamed);
    await button(row(vikram, renamed), /^Edit meeting/).click();
    await dialog(vikram).getByLabel("Start", { exact: true }).fill("21:45");
    await button(vikram, "Save changes").click();
    await gone(dialog(vikram));
    await meetings(dev);
    await row(dev, renamed).getByText(/9:45/).first().waitFor();
  }],
  ["take one person out and put the person in again", async () => {
    await details(vikram, renamed);
    await button(row(vikram, renamed), /^Change people/).click();
    await dialog(vikram).getByRole("checkbox", { name: /Kabir Patel/ }).first().uncheck();
    await button(vikram, "Save people").click();
    await gone(dialog(vikram));
    await details(vikram, renamed);
    if (await row(vikram, renamed).getByText(/Kabir Patel/).count()) throw new Error("Kabir is still invited");
    await button(row(vikram, renamed), /^Invite people/).click();
    await choose(vikram, "Kabir Patel");
    await dialog(vikram).getByRole("button", { name: /^Invite/ }).last().click();
    await gone(dialog(vikram));
    await details(vikram, renamed);
    await row(vikram, renamed).getByText(/Kabir Patel/).first().waitFor();
  }],
  ["give it to another organizer", async () => {
    await details(vikram, renamed);
    await more(vikram, renamed, "Give to another organizer");
    await dialog(vikram).getByLabel("New organizer").click();
    await vikram.getByRole("option", { name: /Dev Kulkarni/ }).click();
    await button(vikram, "Give to this person").click();
    await gone(dialog(vikram));
    await details(dev, renamed);
    await button(row(dev, renamed), /^Edit meeting/).waitFor();
  }],
  ["cancel it, after a question", async () => {
    await more(dev, renamed, "Cancel meeting");
    await see(dev, "Cancel this meeting?");
    await dialog(dev).getByRole("button", { name: /^Cancel (this )?meeting$/ }).last().click();
    await gone(dialog(dev));
    await meetings(vikram);
    if (await button(vikram, new RegExp(`^(Join|Start) ${renamed}`)).count()) throw new Error("a cancelled meeting can be joined");
  }],
  ["plan a meeting that repeats, and cancel one date", async () => {
    await plan(series, ["Dev Kulkarni"], async () => { await vikram.getByText("Repeats", { exact: true }).click(); });
    await gone(dialog(vikram));
    await details(vikram, series);
    await more(vikram, series, "Cancel this date");
    await dialog(vikram).getByRole("button", { name: "Cancel this date" }).last().click();
    await gone(dialog(vikram));
    await meetings(vikram);
    await button(vikram, "Show later meetings").click();
    const next = vikram.getByRole("listitem").filter({ hasText: series }).filter({ hasNotText: "Cancelled" }).first();
    await button(next, /^Details/).click();
    await more(vikram, series, "Cancel all dates");
    await dialog(vikram).getByRole("button", { name: "Cancel all dates" }).last().click();
    await gone(dialog(vikram));
  }],
  ["refuse a meeting without title", async () => {
    await meetings(vikram);
    await button(vikram, "New meeting").click();
    await button(vikram, "Schedule meeting").click();
    await see(vikram, "Give the meeting a title.");
    await see(vikram, /^Choose at least one person/);
    await vikram.keyboard.press("Escape");
  }],
  ["only a guest, who waits and is not let in", async () => {
    await plan(guests, [], async () => {
      await vikram.getByText("People outside the company can join").click();
      await dialog(vikram).getByText("Start now", { exact: true }).click();
    }, "Start meeting");
    await see(vikram, "Meeting is ready");
    const link = await dialog(vikram).getByRole("textbox").first().inputValue().catch(() => "") || (await dialog(vikram).innerText()).match(/https?:\/\/\S+/)?.[0];
    await button(vikram, "Go to the meeting").click();
    await button(vikram, /^(join now|start meeting)$/i).click();
    await button(vikram, /^leave meeting$/i).waitFor({ timeout: 60_000 });
    const guest = await signIn(null);
    await guest.goto("/" + link.split("/").slice(3).join("/"));
    await guest.getByRole("textbox", { name: /name/i }).fill("Gopal Crane");
    await button(guest, /^ask to join$/i).click();
    await button(vikram, /^(reject|deny|don.t let in|refuse)/i).click({ timeout: 30_000 });
    await guest.getByText(/not let you in|did not let|not approved|declined|rejected/i).first().waitFor({ timeout: 30_000 });
    await guest.context().close();
  }],
  ["no internet: the list says so and comes back", async () => {
    await meetings(dev);
    await dev.context().setOffline(true);
    await button(dev, "Past").click();
    await dev.getByText(/offline|no internet|could not be loaded|connection/i).first().waitFor();
    await dev.context().setOffline(false);
    await meetings(dev);
    await row(dev, "").waitFor();
  }],
];
let failed = 0;
for (const [index, [name, run]] of SCENARIOS.entries()) {
  if (only.length && !only.includes(String(index + 1))) continue;
  try {
    await run();
    console.log(`PASS ${index + 1} ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${index + 1} ${name}: ${String(e.message).split("\n").slice(0, 3).join(" ").replace(/https?:\/\/\S+/g, "<link>").slice(0, 260)}`);
    await vikram.screenshot({ path: path.join(folder, `scenario-${index + 1}-vikram.png`) }).catch(() => {});
    await dev.screenshot({ path: path.join(folder, `scenario-${index + 1}-dev.png`) }).catch(() => {});
    await Promise.all([vikram, dev].map((on) => on.context().setOffline(false)));
  }
}
await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
