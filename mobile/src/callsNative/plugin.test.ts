// T030: the config plugin that generates the Android bridge. No Android SDK
// runs here, so these checks are structural: the manifest, Gradle and
// MainApplication changes, the rendered Kotlin package, and that the Kotlin
// templates expose exactly what the JS bridge calls and parse exactly the
// payload the server sends.
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { alertGroups } from "../features/notifications/alertGroups";

const require = createRequire(import.meta.url);
const plugin = require("../../plugins/withNativeCalls.js");
const templates = path.join(__dirname, "../../plugins/nativeCalls/android");
const kotlin = (file: string) => readFileSync(path.join(templates, file), "utf8");

function manifest() {
  return {
    manifest: {
      $: { "xmlns:android": "http://schemas.android.com/apk/res/android" },
      "uses-permission": [{ $: { "android:name": "android.permission.FOREGROUND_SERVICE_MICROPHONE" } }],
      application: [{ $: {}, activity: [{ $: { "android:name": ".MainActivity" } }], service: [{ $: { "android:name": ".SchachCallService" } }] }],
    },
  };
}

describe("withNativeCalls", () => {
  it("declares the Telecom permissions, services, activity and FCM priority once", () => {
    const m = plugin.applyManifest(plugin.applyManifest(manifest()));
    const root = m.manifest;
    const permissions = root["uses-permission"].map((p: { $: Record<string, string> }) => p.$["android:name"]);
    for (const name of plugin.PERMISSIONS) expect(permissions.filter((p: string) => p === name)).toHaveLength(1);
    expect(permissions).toContain("android.permission.MANAGE_OWN_CALLS");
    expect(root["uses-feature"]).toEqual([{ $: { "android:name": "android.software.telecom", "android:required": "false" } }]);
    expect(root["uses-sdk"][0].$["tools:overrideLibrary"]).toBe("androidx.core.telecom");
    const app = root.application[0];
    const services = Object.fromEntries(app.service.map((s: { $: Record<string, string> }) => [s.$["android:name"], s]));
    expect(Object.keys(services)).toEqual([".SchachCallService", ".SchachTelecomCallService", ".SchachCallMessagingService", ".SchachCallTaskService"]);
    expect(services[".SchachTelecomCallService"].$["android:foregroundServiceType"]).toBe("phoneCall|microphone");
    const fcm = services[".SchachCallMessagingService"]["intent-filter"][0];
    expect(fcm.$["android:priority"]).toBe("1"); // expo-notifications uses -1
    expect(fcm.action[0].$["android:name"]).toBe("com.google.firebase.MESSAGING_EVENT");
    for (const s of Object.values(services) as Array<{ $: Record<string, string> }>)
      if (s.$["android:name"] !== ".SchachCallService") expect(s.$["android:exported"]).toBe("false");
    const activity = app.activity.find((a: { $: Record<string, string> }) => a.$["android:name"] === ".SchachIncomingCallActivity");
    expect(activity.$).toMatchObject({ "android:exported": "false", "android:showWhenLocked": "true", "android:turnScreenOn": "true" });
  });

  it("M10-T08, M10-T09: declares the locked page and the parts of an alert once, for this app only", () => {
    const app = plugin.applyManifest(plugin.applyManifest(manifest())).manifest.application[0];
    const named = (list: { $: Record<string, string> }[], name: string) => list.filter((entry) => entry.$["android:name"] === name);
    for (const name of [".SchachIncomingCallActivity", ".SchachLockedCallActivity", ".SchachAlertActivity"]) {
      expect(named(app.activity, name)).toHaveLength(1);
      expect(named(app.activity, name)[0].$["android:exported"]).toBe("false");
    }
    expect(named(app.receiver, ".SchachAlertActionReceiver")).toEqual([
      { $: { "android:name": ".SchachAlertActionReceiver", "android:exported": "false" } },
    ]);
    // A tap on an alert never shows anything over the lock.
    expect(named(app.activity, ".SchachAlertActivity")[0].$["android:showWhenLocked"]).toBeUndefined();
  });

  it("adds the Gradle dependencies once and fails loudly on an unknown build file", () => {
    const gradle = "android {\n}\ndependencies {\n    implementation(\"com.facebook.react:react-android\")\n}\n";
    const once = plugin.applyGradle(gradle);
    expect(plugin.applyGradle(once)).toBe(once);
    expect(once).toContain('implementation "androidx.core:core-telecom:1.0.0"');
    expect(once).toContain("firebase-messaging");
    expect(() => plugin.applyGradle("android {}\n")).toThrow(/dependencies/);
  });

  it("registers the package once in MainApplication", () => {
    const source = "override fun getPackages() = PackageList(this).packages.apply {\n}\n";
    const once = plugin.applyMainApplication(source);
    expect(plugin.applyMainApplication(once)).toBe(once);
    expect(once.match(/SchachNativeCallsPackage/g)).toHaveLength(1);
    expect(() => plugin.applyMainApplication("class X")).toThrow(/MainApplication/);
  });

  it("renders every template into the app package, escaping Kotlin keywords", () => {
    const files = plugin.renderTemplates("com.schachengineers.workspace");
    // Every template of the folder is put into the build.
    expect(Object.keys(files).sort()).toEqual(readdirSync(templates).filter((file) => file.endsWith(".kt")).sort());
    expect(Object.keys(files)).toHaveLength(12);
    for (const source of Object.values(files) as string[]) {
      expect(source.startsWith("package com.schachengineers.workspace\n")).toBe(true);
      expect(source).not.toContain("__PACKAGE__");
    }
    expect((plugin.renderTemplates("com.example.object") as Record<string, string>)["NativeCallStore.kt"]).toContain("package com.example.`object`");
  });

  it("U-NOTIF-12: puts the page, the font, the helmet and the icons into the build, and everything that the code names", () => {
    const files = plugin.renderResources() as Record<string, Buffer | string>;
    for (const name of ["layout/schach_incoming_call.xml", "drawable-nodpi/schach_mark.png", "font/schach_regular.ttf", "font/schach_bold.ttf", "font/schach_extrabold.ttf"])
      expect(files[name]?.length, name).toBeGreaterThan(100);
    // Android takes only these letters in the name of a file.
    for (const name of Object.keys(files)) expect(name).toMatch(/^(layout|drawable|drawable-nodpi|font)\/[a-z][a-z0-9_]*\.(xml|png|ttf)$/);
    const page = files["layout/schach_incoming_call.xml"]!.toString();
    const sources = [...Object.values(plugin.renderTemplates("com.example.app") as Record<string, string>), page].join("\n");
    const made = Object.keys(files).map((name) => name.replace(/-nodpi/, "").replace(/\.\w+$/, ""));
    const named = [...sources.matchAll(/(?:R\.|@)(drawable|font|layout)[./](schach_\w+)/g)].map((m) => `${m[1]}/${m[2]}`);
    expect(named.length).toBeGreaterThan(10);
    for (const name of named) expect(made).toContain(name);
    const ids = [...page.matchAll(/@\+id\/(\w+)/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [, id] of sources.matchAll(/R\.id\.(\w+)/g)) expect(ids).toContain(id);
  });
});

describe("Kotlin templates agree with the JS bridge and the server payload", () => {
  it("exposes every method the JS bridge declares", () => {
    const bridge = readFileSync(path.join(__dirname, "bridge.ts"), "utf8");
    const declared = [...bridge.slice(bridge.indexOf("export interface SchachNativeCallsModule"), bridge.indexOf("export const NATIVE_CALL_ACTION_EVENT")).matchAll(/^\s{2}(\w+)\(/gm)].map(
      (m) => m[1],
    );
    const module = kotlin("SchachNativeCallsModule.kt");
    const exposed = [...module.matchAll(/@ReactMethod fun (\w+)\(/g)].map((m) => m[1]);
    expect(declared.length).toBeGreaterThan(10);
    expect([...exposed].sort()).toEqual([...declared].sort());
    expect(module).toContain('override fun getName() = "SchachNativeCalls"');
  });

  it("M10-T06: reads the phone settings of calls and opens the page for each", () => {
    const engine = kotlin("NativeCallEngine.kt");
    const read = engine.slice(engine.indexOf("fun callSettings("), engine.indexOf("fun openCallSettings("));
    for (const key of ["alerts", "callGroup", "lockScreen", "callSystem"]) expect(read).toContain(`"${key}"`);
    // Android 14 brought the switch for the lock screen; before that there is nothing to say.
    expect(read).toMatch(/SDK_INT < Build\.VERSION_CODES\.UPSIDE_DOWN_CAKE\) return ""/);
    expect(read).toContain("canUseFullScreenIntent()");
    // Reading must not make a group or arm the ringing.
    expect(read).not.toMatch(/channels\(context\)|setArmed/);
    const open = engine.slice(engine.indexOf("fun openCallSettings("), engine.indexOf("// ---- incoming"));
    for (const page of ["ACTION_APP_NOTIFICATION_SETTINGS", "ACTION_CHANNEL_NOTIFICATION_SETTINGS", "ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT", "ACTION_APPLICATION_DETAILS_SETTINGS"])
      expect(open).toContain(page);
  });

  it("parses exactly the keys the server sends (backend/platform/call_native_delivery.go)", () => {
    const store = kotlin("NativeCallStore.kt");
    expect(store).toContain('INVITE_KEYS = setOf("callId", "companyId", "eventId", "expiresAt", "kind", "type", "v")');
    expect(store).toContain('CANCEL_KEYS = setOf("callId", "companyId", "reason", "type", "v")');
    expect(store).toContain('CANCEL_REASONS = setOf("answered_elsewhere", "cancelled", "declined", "missed", "ended", "unavailable")');
  });

  it("uses the event and task names the JS side listens to", () => {
    const engine = kotlin("NativeCallEngine.kt");
    for (const name of ["SchachNativeCallAction", "SchachNativeCallAudio", "SchachNativeCallPending", "android_telecom_v1"]) expect(engine).toContain(`"${name}"`);
    expect(kotlin("SchachCallTaskService.kt")).toContain('TASK = "SchachNativeCall"');
    const entry = readFileSync(path.join(__dirname, "../../index.ts"), "utf8");
    expect(entry).toContain('registerHeadlessTask("SchachNativeCall"');
    // Fix round 1: registered on Android only.
    expect(entry).toMatch(/if \(Platform\.OS === "android"\)\s*AppRegistry\.registerHeadlessTask/);
  });

  it("posts the cold-start ring before asking React Native to validate the invitation", () => {
    const engine = kotlin("NativeCallEngine.kt");
    const receive = kotlin("SchachCallMessagingService.kt");
    const service = kotlin("SchachTelecomCallService.kt");
    const incoming = engine.slice(engine.indexOf("fun incoming("), engine.indexOf("fun finishInitialRing("));
    const finish = engine.slice(engine.indexOf("fun finishInitialRing("), engine.indexOf("fun confirm("));
    const started = service.slice(service.indexOf("ACTION_RING ->"), service.indexOf("ACTION_CONNECTING ->"));
    const fallback = service.slice(service.indexOf("fun ring("), service.indexOf("fun connecting("));

    expect(incoming).toContain("SchachTelecomCallService.ring(context, call.callId)");
    expect(incoming).not.toContain("SchachCallTaskService.start");
    expect(finish).toContain("val complete = call.initialRingComplete ?: return");
    expect(finish).toContain('SchachCallTaskService.start(context, action("validate", call))');
    expect(receive).toContain("posted.await(remaining, TimeUnit.MILLISECONDS)");
    expect(started).toMatch(/start\(NativeCallEngine\.ringingNotification.*\r?\n\s*NativeCallEngine\.finishInitialRing/);
    expect(fallback).toMatch(/if \(!startForegroundService[\s\S]+\.notify\([\s\S]+NativeCallEngine\.finishInitialRing/);
    expect(engine).toContain(".setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)");
  });

  it("rings by itself from the first notice until the call is answered or gone", () => {
    const engine = kotlin("NativeCallEngine.kt");
    const body = (name: string) => engine.slice(engine.indexOf(`fun ${name}(`), engine.indexOf("\n  }\n", engine.indexOf(`fun ${name}(`)));
    // Android 16 stops the sound of a notice that is posted again, and confirm() posts it again.
    const group = engine.slice(engine.indexOf("NotificationChannel(RING_CHANNEL"), engine.indexOf("NotificationChannel(ONGOING_CHANNEL"));
    expect(group).toContain("setSound(null, null)");
    expect(engine).not.toContain("FLAG_INSISTENT");
    for (const name of ["finishInitialRing", "answering", "startActive", "reset", "quietRemove", "finish"]) expect(body(name), name).toContain("SchachRinger.sync(context)");
    for (const name of ["reset", "quietRemove", "finish"]) expect(body(name).indexOf("SchachRinger.sync"), name).toBeGreaterThan(body(name).search(/NativeCallStore\.(remove|clear)\(/));
    // The phone decides: silent, Do Not Disturb, the group of the settings, and the power key.
    const ringer = kotlin("SchachRinger.kt");
    for (const rule of ["RINGER_MODE_SILENT", "INTERRUPTION_FILTER_NONE", "callsPassDoNotDisturb", "group.importance <", "ACTION_SCREEN_OFF"]) expect(ringer).toContain(rule);
  });

  it("never holds the microphone while a call only rings", () => {
    const service = kotlin("SchachTelecomCallService.kt");
    // Ringing, connecting and the first start of the active call: phoneCall only.
    const ringing = service.slice(service.indexOf("ACTION_RING ->"), service.indexOf("ACTION_CONNECTING ->"));
    expect(ringing).toContain("start(NativeCallEngine.ringingNotification(this, call), withMicrophone = false)");
    for (const action of ["ACTION_CONNECTING", "ACTION_ONGOING"])
      expect(service).toMatch(new RegExp(`${action} -> .*withMicrophone = false`));
    expect(service.slice(service.indexOf("ACTION_RING ->"), service.indexOf("ACTION_MICROPHONE ->"))).not.toContain("withMicrophone = true");
  });

  it("fix round 1 (I5, I8): microphone only from the foreground, and startForeground before any stop", () => {
    const service = kotlin("SchachTelecomCallService.kt");
    // The microphone type is added to a running phoneCall service, only for an
    // active call and only while the app is in the foreground; a refusal keeps
    // the phoneCall service and asks the person to open the app.
    expect(service).toMatch(/ACTION_MICROPHONE -> if \(call != null && call\.state == "active"\) addMicrophone\(call\)/);
    expect(service).toMatch(/if \(microphone \|\| !appInForeground\(this\)\)/);
    const add = service.slice(service.indexOf("private fun addMicrophone"), service.indexOf("private fun blocked"));
    expect(add).toContain("blocked(call)");
    expect(add).not.toContain("stopSelf");
    // A foreground start for a call that is already gone still calls startForeground first.
    const placeholder = service.slice(service.indexOf("private fun stopPlaceholder"), service.indexOf("private fun stopIfIdle"));
    expect(placeholder.indexOf("startForeground")).toBeGreaterThan(-1);
    expect(placeholder.indexOf("startForeground")).toBeLessThan(placeholder.indexOf("stopIfIdle()"));
    const ringing = service.slice(service.indexOf("ACTION_RING ->"), service.indexOf("ACTION_CONNECTING ->"));
    expect(ringing).toContain("} else stopPlaceholder()");
    for (const action of ["ACTION_CONNECTING", "ACTION_ONGOING"])
      expect(service).toMatch(new RegExp(`${action} -> if \\(call != null\\) start\\(.*\\) else stopPlaceholder\\(\\)`));
  });

  it("fix round 1 (I3, I4, I9): answer timeout, unlock before media, fixed copy above the keyguard", () => {
    const engine = kotlin("NativeCallEngine.kt");
    expect(engine).toMatch(/const val ANSWER_TIMEOUT_MS = 30_000L/);
    expect(engine).toMatch(/scheduleAnswerTimeout\(context\.applicationContext, call\)/);
    expect(engine).toMatch(/known\.state == "answering"\) dismiss\(context, call\.callId, "failed"\)/);
    // A Telecom answer on a locked phone waits for unlock before the app joins.
    expect(engine).toMatch(/call\.awaitingUnlock = fromTelecom && locked\(context\)/);
    expect(engine).toMatch(/if \(call\.awaitingUnlock\) awaitUnlock\(context\.applicationContext\) else handOver\(context, call\)/);
    // The connecting notification is on a high-importance channel (full-screen intent allowed).
    expect(engine).toMatch(/NotificationChannel\(CONNECTING_CHANNEL, "Joining calls", NotificationManager\.IMPORTANCE_HIGH\)/);
    expect(engine).toMatch(/NotificationCompat\.Builder\(context, CONNECTING_CHANNEL\)/);
    // Expired queued answers are dismissed, never left ringing or connecting.
    expect(kotlin("SchachNativeCallsModule.kt")).toContain("NativeCallEngine.dropAnswers(context, pending.expiredAnswers)");
    // A Telecom disconnect is never turned into a server decline.
    const disconnect = engine.slice(engine.indexOf("onDisconnect = {"), engine.indexOf("onSetActive"));
    expect(disconnect).not.toContain("decline(");
    // Notifications off: no native ring, and a confirm reports false.
    expect(engine.match(/areNotificationsEnabled\(\)/g)?.length).toBeGreaterThanOrEqual(3);
    // Startup waits for Telecom's registration before reporting ownership (I7).
    expect(engine).toMatch(/withTimeoutOrNull\(REGISTER_TIMEOUT_MS\) \{ registered\.await\(\) \} == true/);
    // D-NOTIF-01: a locked phone says who calls. Only the name of a group follows "Show details", and nothing shows
    // before the server confirmed the call.
    const name = engine.slice(engine.indexOf("fun shownName("), engine.indexOf("fun shownLine("));
    expect(name).toContain('call.state == "provisional" -> "Workspace"');
    expect(name).toContain('locked(context) && phoneHidesNames(context) -> "Workspace call"');
    expect(name).toContain('locked(context) && hidesGroup(call) -> "Group call"');
    expect(engine).toContain("private fun hidesGroup(call: NativeCall) = call.groupName.isNotEmpty() && !call.showDetails");
    expect(kotlin("SchachIncomingCallActivity.kt")).toContain("NativeCallEngine.shownName(this, call)");
  });

  it("M10-T07: declines without unlocking, and unlocks before a reply or a joined call", () => {
    const page = kotlin("SchachIncomingCallActivity.kt");
    const decline = page.slice(page.indexOf("red.setOnClickListener"), page.indexOf("val (green"));
    expect(decline).toContain("NativeCallEngine.decline(");
    expect(decline).not.toContain("unlocked(");
    expect(page).toMatch(/unlocked\(call\) \{\s*NativeCallEngine\.reply\(/);
    expect(page).toContain("unlocked(call) { proceed(call) }");
    // The reply is queued after the decline, which drops what waits for the call.
    const engine = kotlin("NativeCallEngine.kt");
    const reply = engine.slice(engine.indexOf("fun reply("), engine.indexOf("fun later("));
    expect(reply.indexOf("decline(context, callId)")).toBeGreaterThan(-1);
    expect(reply.indexOf("decline(context, callId)")).toBeLessThan(reply.indexOf('actionJson("reply", call)'));
  });

  it("M10-T08: only a voice call may go on without unlocking, on its own page", () => {
    const engine = kotlin("NativeCallEngine.kt");
    const rule = engine.slice(engine.indexOf("fun canTalkLocked("), engine.indexOf("fun answerLocked("));
    for (const part of ["TALK_WHILE_LOCKED", 'call.kind == "audio"', "roomReady", "locked(context)", "RECORD_AUDIO"]) expect(rule).toContain(part);
    const page = kotlin("SchachLockedCallActivity.kt");
    // The app itself opens only after the unlock.
    const unlock = page.slice(page.indexOf("private fun unlock()"), page.indexOf("companion object"));
    expect(unlock).toContain("override fun onDismissSucceeded() = openApp()");
    expect(page.match(/launchIntent/g)).toHaveLength(1);
  });

  it("M10-T09: alerts use the groups of the app, wait 5 seconds, and lock Reply, Approve and Reject", () => {
    const alerts = kotlin("SchachAlerts.kt");
    const groups = [...alerts.matchAll(/Group\("([\w-]+)", "(\w+)", NotificationManager\.IMPORTANCE_(\w+)\)/g)].map(([, id, name, importance]) => ({ id, name, importance }));
    const byId = (a: { id?: string }, b: { id?: string }) => (a.id ?? "").localeCompare(b.id ?? "");
    expect(groups.sort(byId)).toEqual(Object.values(alertGroups).map(({ id, name, importance }) => ({ id, name, importance })).sort(byId));
    expect(alerts).toContain("const val WORDS_WAIT_MS = 5_000L");
    expect(alerts).toContain('NEEDS_UNLOCK = setOf("reply", "retry", "approve", "reject")');
    expect(alerts).toContain(".setAuthenticationRequired(id in NEEDS_UNLOCK)");
    // Details off: a locked phone gets the general text, and the words are off every lock screen.
    expect(alerts).toMatch(/hide && !alert\.optBoolean\("showDetails"\)\) plain\(context, alert\)/);
    expect(alerts).toContain("NotificationCompat.VISIBILITY_PRIVATE else NotificationCompat.VISIBILITY_SECRET");
    const plain = alerts.slice(alerts.indexOf("private fun plain("), alerts.indexOf("private fun full("));
    expect(plain).not.toMatch(/"(title|text|person)"|addAction/);
    // Signing out takes every alert away and lets none in.
    const engine = kotlin("NativeCallEngine.kt");
    expect(engine.slice(engine.indexOf("fun reset("), engine.indexOf("// ---- Telecom"))).toContain("SchachAlerts.reset(");
    expect(alerts.slice(alerts.indexOf("fun reset("), alerts.indexOf("// ---- arriving"))).toMatch(/putBoolean\(ARMED, false\)[\s\S]*cancel\(context, tag\)/);
    // The name of the event that the app listens to.
    expect(readFileSync(path.join(__dirname, "bridge.ts"), "utf8")).toContain('"SchachAlertOpened"');
    expect(alerts).toContain('OPENED_EVENT = "SchachAlertOpened"');
  });

  it("fix round 2 (N1, N2): queued answers die with their call; audio state is kept per call", () => {
    const engine = kotlin("NativeCallEngine.kt");
    const store = kotlin("NativeCallStore.kt");
    const section = (from: string, to: string) => engine.slice(engine.indexOf(from), engine.indexOf(to));
    // N1: finishing or quietly removing a call purges its queued answer.
    expect(store).toMatch(/fun purgePending\(context: Context, callId: String\)/);
    expect(section("private fun finish(", "private fun scheduleExpiry")).toContain("NativeCallStore.purgePending(context, call.callId)");
    expect(section("private fun quietRemove(", "private fun scheduleAnswerTimeout")).toContain("NativeCallStore.purgePending(context, call.callId)");
    // The app reads the native state before and after /answer.
    expect(kotlin("SchachNativeCallsModule.kt")).toMatch(/fun callState\(callId: String, promise: Promise\) = onMain\(promise\) \{ NativeCallStore\.get\(callId\)\?\.state \?: "" \}/);
    // N2: the collectors store state for the call at all times, and publish only while it owns audio.
    const bind = section("private fun bind(", "private fun disconnect(");
    for (const field of ["state.route = routeName(it)", "state.available = it", "state.muted = it"]) expect(bind).toContain(field);
    expect(bind).not.toMatch(/if \(audioOwner == callId\) \{ *(currentRoute|available|muted) =/);
    // Taking ownership publishes what Telecom reported while the call rang.
    expect(section("fun startActive(", "fun onResume(")).toMatch(/audioOwner = callId\s+emitAudio\(\)/);
    // A finished call's mute never carries over.
    expect(section("private fun finish(", "private fun scheduleExpiry")).toContain("audio.remove(call.callId)?.muted = false");
    // The unlock starts a fresh answer budget.
    expect(section("private fun awaitUnlock(", "private fun stopAwaitingUnlock(")).toContain("scheduleAnswerTimeout(context, call)");
    // The placeholder gives way to a call that still needs the service.
    const service = kotlin("SchachTelecomCallService.kt");
    const placeholder = service.slice(service.indexOf("private fun stopPlaceholder"), service.indexOf("private fun stopIfIdle"));
    expect(placeholder).toMatch(/start\(notificationFor\(remaining\), withMicrophone = false\)/);
    expect(placeholder).toContain("cancel(it.first)");
  });
});
