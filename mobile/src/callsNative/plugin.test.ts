// T030: the config plugin that generates the Android bridge. No Android SDK
// runs here, so these checks are structural: the manifest, Gradle and
// MainApplication changes, the rendered Kotlin package, and that the Kotlin
// templates expose exactly what the JS bridge calls and parse exactly the
// payload the server sends.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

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
    expect(Object.keys(files)).toHaveLength(7);
    for (const source of Object.values(files) as string[]) {
      expect(source.startsWith("package com.schachengineers.workspace\n")).toBe(true);
      expect(source).not.toContain("__PACKAGE__");
    }
    expect((plugin.renderTemplates("com.example.object") as Record<string, string>)["NativeCallStore.kt"]).toContain("package com.example.`object`");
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

  it("never holds the microphone while a call only rings", () => {
    const service = kotlin("SchachTelecomCallService.kt");
    // Ringing, connecting and the first start of the active call: phoneCall only.
    for (const action of ["ACTION_RING", "ACTION_CONNECTING", "ACTION_ONGOING"])
      expect(service).toMatch(new RegExp(`${action} -> .*withMicrophone = false`));
    expect(service).not.toMatch(/ACTION_(RING|CONNECTING|ONGOING) -> .*withMicrophone = true/);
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
    for (const action of ["ACTION_RING", "ACTION_CONNECTING", "ACTION_ONGOING"])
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
    const activity = kotlin("SchachIncomingCallActivity.kt");
    expect(activity).toMatch(/NativeCallEngine\.locked\(this@SchachIncomingCallActivity\) -> "Unlock to see who is calling"/);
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
