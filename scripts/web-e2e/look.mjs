// Opens the pages of the website's meetings one after the other, takes a picture of each and checks it:
// accessibility (axe, when AXE points to axe.min.js), nothing wider than the screen, and the size of what is pressed.
// Test server only.
//   node scripts/web-e2e/look.mjs <person> <width> <folder> [scene …]
import { readFileSync, mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const [who = "ceo", width = "1280", folder = "data/web-e2e/look", ...only] = process.argv.slice(2);
const SERVER = process.env.WEB_URL ?? "http://127.0.0.1:18080";
const { hostname } = new URL(SERVER);
if (!["127.0.0.1", "localhost"].includes(hostname)) throw new Error("Only the test server of this computer.");
mkdirSync(folder, { recursive: true });
const AXE = process.env.AXE ? readFileSync(process.env.AXE, "utf8") : "";
const password = readFileSync("README.md", "utf8").match(/SchachDemo![0-9]+/)[0];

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
const { chromium } = playwright();
const browser = await chromium.launch({ channel: "chrome", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
const size = { width: +width, height: +width < 600 ? 800 : 800 };
const newPage = async (person) => {
  const context = await browser.newContext({ baseURL: SERVER, viewport: size, permissions: ["camera", "microphone", "notifications", "clipboard-read", "clipboard-write"], timezoneId: "Asia/Kolkata", reducedMotion: "reduce" });
  if (person) {
    const answer = await context.request.post("/api/auth/login", { data: { email: `${person}@schach.demo`, password }, headers: { Origin: SERVER } });
    if (!answer.ok()) throw new Error(`the sign-in was refused (${answer.status()})`);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on("pageerror", (e) => console.log("   PAGE ERROR", String(e).slice(0, 200)));
  return page;
};
const page = await newPage(who);
let guest = null;
const totals = new Map();

async function look(name, on = page) {
  await on.waitForTimeout(500);
  await on.screenshot({ path: path.join(folder, `${name}-${width}.png`) });
  if (AXE) await on.evaluate(AXE);
  const found = await on.evaluate(async (axeIsHere) => {
    const root = [...document.querySelectorAll('[role="dialog"]')].at(-1) ?? document.body;
    const problems = axeIsHere
      ? (await window.axe.run(root, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] })).violations.map((v) => `${v.impact}: ${v.id} x${v.nodes.length} ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`)
      : [];
    const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden" ? r : null; };
    const small = [...root.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,[role=button],[role=combobox]')].flatMap((e) => {
      const box = e.matches("input[type=checkbox],input[type=radio],[role=checkbox]") ? e.closest("label") ?? document.querySelector(`label[for="${e.id}"]`) ?? e : e;
      const r = seen(box);
      return r && (r.height < 36 || r.width < 36) ? [`${(e.getAttribute("aria-label") || e.textContent || e.id).trim().slice(0, 26)} ${Math.round(r.width)}x${Math.round(r.height)}`] : [];
    });
    const wide = document.documentElement.scrollWidth > innerWidth + 1 ? [`page is ${document.documentElement.scrollWidth} wide`] : [];
    const tiny = [...root.querySelectorAll("*")].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && seen(e) && parseFloat(getComputedStyle(e).fontSize) < 12).length;
    return { problems, small: [...new Set(small)], wide, tiny };
  }, !!AXE);
  console.log(`== ${name}`);
  for (const p of [...found.problems, ...found.wide]) {
    console.log("  ", p.slice(0, 230));
    totals.set(p.split(" x")[0], (totals.get(p.split(" x")[0]) ?? 0) + 1);
  }
  if (found.small.length) console.log("   small:", found.small.slice(0, 8).join("; "));
  if (found.tiny) console.log("   text under 12:", found.tiny);
}
const button = (name, on = page) => on.getByRole("button", { name }).first();
const close = async () => { await page.keyboard.press("Escape"); await page.waitForTimeout(300); };
const open = async (view) => { await page.goto(`/#/${view}`); await page.reload(); await page.waitForLoadState("networkidle").catch(() => {}); };
const row = () => page.getByRole("listitem").filter({ hasText: "Look at the crane" }).first();
const details = async () => { await open("meetings"); await button(/^Details, Look at the crane/).click(); await row().getByText(/^People, /).waitFor(); };
const tool = (name, more = false) => async (scene) => {
  await details();
  if (more) await button(/^More for /).click();
  await button(name).click();
  await page.waitForLoadState("networkidle").catch(() => {});
  await look(scene); await close();
};

const SCENES = {
  "01-meetings": async (s) => { await open("meetings"); await look(s); },
  "02-new": async (s) => { await open("meetings"); await button("New meeting").click(); await look(s); },
  "03-new-empty": async (s) => { await button("Schedule meeting").click(); await look(s); },
  "04-new-repeats": async (s) => {
    await page.getByLabel("Title").fill("Slab pour of level 9");
    for (const at of [0, 2, 4]) await page.getByRole("list", { name: "Colleagues" }).getByRole("checkbox").nth(at).check();
    await page.getByText("Repeats", { exact: true }).click(); await button("More options").click();
    await page.getByText("Repeat options").scrollIntoViewIfNeeded(); await look(s);
    await page.getByLabel("Time zone").scrollIntoViewIfNeeded(); await look(s + "-end"); await close();
  },
  "05-details": async (s) => { await details(); await look(s); await button(/^More for /).click(); await look(s + "-more"); await close(); },
  "06-guest-link": tool(/^Guest link, Look/),
  "07-guests": tool(/^Guests and their links/, true),
  "08-lobby": tool(/^People in the meeting/, true),
  "09-chat": tool("Meeting chat"),
  "10-controls": tool(/^Host tools/, true),
  "11-edit": tool("Edit meeting"),
  "12-invite": tool("Invite people"),
  "13-invitees": tool("Change people"),
  "14-transfer": tool("Give to another organizer", true),
  "15-cancel": tool("Cancel meeting", true),
  "16-past": async (s) => { await open("meetings"); await button("Past").click(); await page.waitForTimeout(800); await look(s); },
  "17-nothing-found": async (s) => { await open("meetings"); await page.getByLabel("Find a meeting").fill("zebra"); await look(s); },
  "18-calendar": async (s) => { await open("calendar"); await look(s); },
  "20-prejoin": async (s) => { await open("meetings"); await button(/^(Start|Join) Look at the crane/).click(); await page.waitForTimeout(2500); await look(s); },
  "21-in-meeting": async (s) => { await page.getByRole("button", { name: /^(join now|join meeting|ask to join|start meeting)$/i }).last().click(); await button(/^leave meeting$/i).waitFor({ timeout: 60_000 }); await page.waitForTimeout(2500); await look(s); },
  "22-more": async (s) => { await button("More meeting tools").click(); await look(s); await page.keyboard.press("Escape"); },
  "23-chat": async (s) => {
    await button("Meeting chat").click(); const box = page.getByRole("textbox", { name: /message/i }).last();
    await box.fill("The crane stands on the north side."); await box.press("Enter"); await page.waitForTimeout(1500); await look(s);
    if (await box.inputValue()) throw new Error("Enter did not send"); await button("Close meeting tools").click();
  },
  "24-people": async (s) => { await button(/^People [0-9]/).click(); await look(s); await button("Close meeting tools").click(); },
  "25-hands": async (s) => { await button("More meeting tools").click(); await button("Raise hand and polls").click(); await look(s); await button("Close meeting tools").click(); },
  "26-off": async (s) => { await button("Mic on, turn off").click(); await button("Video on, turn off").click(); await page.waitForTimeout(1200); await look(s); },
  "30-guest-join": async (s) => { guest = await newPage(null); await guest.goto("/" + process.env.GUEST_LINK.split("/").slice(3).join("/")); await guest.waitForTimeout(2500); await look(s, guest); },
  "31-guest-waiting": async (s) => { await guest.getByRole("textbox", { name: /name/i }).fill("Gopal Crane"); await button(/^ask to join$/i, guest).click(); await guest.waitForTimeout(2000); await look(s, guest); },
  "32-host-sees-guest": async (s) => { await page.waitForTimeout(5000); await look(s); },
  "33-guest-in": async (s) => { await button(/^(let in|admit|approve)/i).click(); await guest.waitForTimeout(6000); await look(s, guest); },
  "34-guest-more": async (s) => { await button(/^more/i, guest).click(); await look(s, guest); },
  "35-two-people": async (s) => look(s),
  "36-leave": async (s) => { await button("Leave meeting").click(); await look(s); await page.keyboard.press("Escape"); },
  "40-panels": async () => {
    const names = await page.getByRole("button").evaluateAll((all) => all.filter((e) => e.offsetParent).map((e) => e.getAttribute("aria-label") || e.innerText.trim()));
    console.log("   buttons in the meeting:", names.join(" / "));
  },
};
let failed = 0;
for (const [name, run] of Object.entries(SCENES)) {
  if (only.length && !only.some((o) => name.startsWith(o))) continue;
  try { await run(name); } catch (e) { failed++; console.log(`== ${name} FAILED: ${String(e.message).split("\n")[0]}`); await page.screenshot({ path: path.join(folder, `${name}-${width}-failed.png`) }).catch(() => {}); }
}
console.log("TOTAL", [...totals].map(([k, n]) => `${k} (${n})`).join(", ") || "nothing found", "failed scenes:", failed);
await browser.close();
