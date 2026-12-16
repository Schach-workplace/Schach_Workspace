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
    expect(readFileSync(path.join(__dirname, "../../index.ts"), "utf8")).toContain('registerHeadlessTask("SchachNativeCall"');
  });

  it("never holds the microphone while a call only rings", () => {
    const service = kotlin("SchachTelecomCallService.kt");
    expect(service).toMatch(/ringing -> ServiceInfo\.FOREGROUND_SERVICE_TYPE_PHONE_CALL\r?\n/);
  });
});
