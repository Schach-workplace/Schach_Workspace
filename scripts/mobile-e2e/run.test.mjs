// U-BASE-06. Run: node --test scripts/mobile-e2e/run.test.mjs
// No phone and no Maestro: two small scripts in a temporary folder play them.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const options = { timeout: 60_000, skip: process.platform !== "win32" && "needs Windows PowerShell" };
const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const SECRET = "fixture-Pass 100% & \"more\"";

const FAKE_ADB = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const file = new URL("phone.json", import.meta.url);
const phone = JSON.parse(readFileSync(file, "utf8"));
const args = process.argv.slice(2);
if (args[0] === "-s") args.splice(0, 2);
const line = args.join(" ");
appendFileSync(new URL("adb.log", import.meta.url), line + "\\n");
const save = (change) => writeFileSync(file, JSON.stringify({ ...phone, ...change }));
let found;
if (line === "devices") console.log("List of devices attached\\n" + phone.devices.map((d) => d.join("\\t")).join("\\n") + "\\n");
else if (line.startsWith("shell dumpsys activity")) console.log("  mKeyguardShowing=" + phone.locked + "\\n  mWakefulness=Awake");
else if (line === "shell wm size") console.log("Physical size: 1440x3120\\nOverride size: 1080x2340");
else if (line === "shell wm density") console.log("Physical density: 480" + (phone.density ? "\\nOverride density: " + phone.density : ""));
else if (line === "shell wm density reset") save({ density: null });
else if ((found = /^shell wm density (\\d+)$/.exec(line))) save({ density: Number(found[1]) });
else if (line === "shell settings get system font_scale") console.log(String(phone.font));
else if (line === "shell settings delete system font_scale") save({ font: null });
else if ((found = /^shell settings put system font_scale ([\\d.]+)$/.exec(line))) save({ font: found[1] });
else if (line.startsWith("shell pm path ")) console.log("package:/data/app/base.apk");
else if (line.startsWith("shell dumpsys package ")) console.log("    flags=[ " + (phone.debuggable ? "DEBUGGABLE " : "") + "HAS_CODE ]\\n    versionName=" + (phone.version ?? "1.0.0"));
else if (!/^reverse tcp:\\d+ tcp:\\d+$/.test(line)) process.exit(9);
`;

const FAKE_MAESTRO = `
import { appendFileSync, existsSync, readFileSync } from "node:fs";
const at = (name) => new URL(name, import.meta.url);
const note = (event) => appendFileSync(at("maestro.log"), JSON.stringify(event) + "\\n");
note({ event: "start", args: process.argv.slice(2), phone: JSON.parse(readFileSync(at("phone.json"), "utf8")) });
console.log("Input text " + process.env.QA_PASSWORD);
if (process.env.FAKE_WAIT) while (!existsSync(at("go"))) await new Promise((done) => setTimeout(done, 50));
note({ event: "end" });
process.exit(Number(process.env.FAKE_EXIT ?? 0));
`;

const READY = { devices: [["FAKE0001", "device"]], locked: false, density: 420, font: "1.1", debuggable: true };
const folders = [];
let server;
let serverUrl;

before(async () => {
  server = createServer((socket) => socket.destroy());
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  serverUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.close();
  for (const folder of folders) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

function setup(phone = READY) {
  const folder = mkdtempSync(join(tmpdir(), "mobile-e2e-"));
  folders.push(folder);
  writeFileSync(join(folder, "adb.mjs"), FAKE_ADB);
  writeFileSync(join(folder, "maestro.mjs"), FAKE_MAESTRO);
  writeFileSync(join(folder, "phone.json"), JSON.stringify(phone));
  writeFileSync(join(folder, "flow.yaml"), "appId: ${QA_APP_ID}\n---\n- launchApp\n");
  return folder;
}

function run(folder, { args = [], env = {} } = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("QA_")));
  const target = args.includes("-ServerUrl") ? [] : ["-ServerUrl", serverUrl];
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", here("run.ps1"), join(folder, "flow.yaml"), ...target, ...args],
    { env: { ...clean, MOBILE_E2E_TEST_DIR: folder, QA_PASSWORD: SECRET, ...env }, stdio: ["ignore", "pipe", "pipe"] },
  );
  const state = { text: "" };
  child.stdout.on("data", (data) => (state.text += data));
  child.stderr.on("data", (data) => (state.text += data));
  state.done = new Promise((done) => child.on("close", (code) => done({ code, text: state.text })));
  return state;
}

const phoneOf = (folder) => JSON.parse(readFileSync(join(folder, "phone.json"), "utf8"));
const events = (folder) => existsSync(join(folder, "maestro.log"))
  ? readFileSync(join(folder, "maestro.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line))
  : [];

async function until(check, text) {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.fail(text());
}

test("without a usable phone it says NOT RUN and ends with 3", options, async () => {
  const cases = [
    [{ devices: [] }, /NOT RUN: no phone/],
    [{ devices: [["FAKE0001", "unauthorized"]] }, /NOT RUN: the phone does not allow USB debugging/],
    [{ locked: true }, /NOT RUN: the phone is locked/],
    [{ devices: [["FAKE0001", "device"], ["FAKE0002", "device"]] }, /NOT RUN: 2 devices/],
    [{ debuggable: false }, /NOT RUN: .* is not a development build/],
    [{ debuggable: false, version: "1.0.0-qa.5" }, /NOT RUN: .* is not a development build/],
  ];
  await Promise.all(cases.map(async ([change, message]) => {
    const folder = setup({ ...READY, ...change });
    const { code, text } = await run(folder).done;
    assert.equal(code, 3, text);
    assert.match(text, message);
    assert.doesNotMatch(text, /PASSED/);
    assert.deepEqual(events(folder), []);
    assert.deepEqual(phoneOf(folder), { ...READY, ...change });
  }));
});

test("sets the screen for the flow and puts the old values back", options, async () => {
  const folder = setup();
  const { code, text } = await run(folder, { args: ["-TaskId", "M0-T04"] }).done;
  assert.equal(code, 0, text);
  const [start] = events(folder);
  assert.equal(start.phone.density, 443); // 1080 pixels are 390 points
  assert.equal(start.phone.font, "1.0");
  assert.ok(start.args.includes(`QA_PASSWORD=${SECRET}`), "the value arrives unchanged");
  assert.ok(!text.includes(SECRET), "the password is not printed");
  assert.deepEqual(phoneOf(folder), READY);
  assert.equal(existsSync(join(folder, "screen-before.json")), false);
  assert.doesNotMatch(readFileSync(join(folder, "adb.log"), "utf8"), /install|pm clear|force-stop/);
});

test("takes the release build of build-android.ps1, whose version ends with -qa", options, async () => {
  const folder = setup({ ...READY, debuggable: false, version: "1.0.0-qa" });
  const { code, text } = await run(folder).done;
  assert.equal(code, 0, text);
});

test("a failed flow ends with 1, and a phone without own values gets none", options, async () => {
  const own = { ...READY, density: null, font: null };
  const folder = setup(own);
  const { code, text } = await run(folder, { args: ["-Width", "360", "-Font", "2.0"], env: { FAKE_EXIT: "1" } }).done;
  assert.equal(code, 1, text);
  assert.equal(events(folder)[0].phone.density, 480);
  assert.equal(events(folder)[0].phone.font, "2.0");
  assert.deepEqual(phoneOf(folder), own);
});

test("a second run waits for the first one", options, async () => {
  const folder = setup();
  const first = run(folder, { env: { FAKE_WAIT: "1" } });
  await until(() => events(folder).length === 1, () => first.text);
  const second = run(folder);
  await until(() => second.text.includes("WAITING"), () => second.text);
  assert.equal(events(folder).length, 1, "the second one did not start");
  writeFileSync(join(folder, "go"), "");
  const results = await Promise.all([first.done, second.done]);
  assert.deepEqual(results.map(({ code }) => code), [0, 0], results.map(({ text }) => text).join("\n---\n"));
  assert.deepEqual(events(folder).map(({ event }) => event), ["start", "end", "start", "end"]);
  assert.deepEqual(phoneOf(folder), READY);
});

test("after a crash it takes the lock over and still knows the owner's values", options, async () => {
  // The killed run left its lock, its saved values and the test values on the phone.
  const folder = setup({ ...READY, density: 443, font: "2.0" });
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  writeFileSync(join(folder, "run.lock"), JSON.stringify({ pid: gone, start: "1", label: "old", childPid: 0, childStart: "" }));
  writeFileSync(join(folder, "screen-before.json"), JSON.stringify({ serial: "FAKE0001", density: 420, font: "1.1" }));
  const { code, text } = await run(folder).done;
  assert.equal(code, 0, text);
  assert.match(text, /That process is gone/);
  assert.deepEqual(phoneOf(folder), READY);
});

test("refuses a server that is not on this computer, another app and a missing flow", options, async () => {
  const folder = setup();
  const results = await Promise.all([
    run(folder, { args: ["-ServerUrl", "https://work.schachengineers.com"] }),
    run(folder, { env: { QA_SERVER_HOST: "192.168.1.5:8080" } }),
    run(folder, { args: ["-AppId", "com.example.other"] }),
    // The flows clear the app data: never the real app of the owner.
    run(folder, { args: ["-AppId", "com.schachengineers.workspace"] }),
  ].map(({ done }) => done));
  for (const { code, text } of results) {
    assert.equal(code, 2, text);
    assert.match(text, /REFUSED/);
  }
  assert.equal(existsSync(join(folder, "adb.log")), false, "the phone was not asked");
});
