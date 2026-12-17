// T030: Android native call delivery. Generated through Expo prebuild; never
// patch generated native projects by hand. The Kotlin sources live as
// templates in plugins/nativeCalls/android and are written into the
// android.package of the generated app (like withCallService.js).
//
// - SchachCallMessagingService: receives FCM before expo-notifications
//   (priority 1 vs -1); handles only the T030 call data messages.
// - SchachTelecomCallService: phoneCall (ringing) / phoneCall|microphone
//   (active call) foreground service.
// - SchachIncomingCallActivity: full-screen incoming call over the lock screen.
// - SchachCallTaskService: the "SchachNativeCall" headless JS task.
// - SchachNativeCallsModule: the JS bridge (mobile/src/callsNative/bridge.ts).
const { withAndroidManifest, withAppBuildGradle, withMainApplication, withDangerousMod } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

// Gradle dependencies the bridge compiles against. core-telecom brings the
// Jetpack Telecom API (self-managed calls, audio endpoints); firebase-messaging
// and coroutines are already in the app through expo-notifications and
// expo-modules-core, but only as implementation dependencies of those modules.
const DEPENDENCIES = [
  'implementation "androidx.core:core-telecom:1.0.0"',
  'implementation "com.google.firebase:firebase-messaging:25.0.1"',
  'implementation "org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2"',
];
const PERMISSIONS = [
  "android.permission.MANAGE_OWN_CALLS",
  "android.permission.FOREGROUND_SERVICE_PHONE_CALL",
  "android.permission.FOREGROUND_SERVICE_MICROPHONE",
  "android.permission.USE_FULL_SCREEN_INTENT",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.VIBRATE",
  "android.permission.WAKE_LOCK",
];
const TEMPLATES = [
  "NativeCallStore.kt",
  "NativeCallEngine.kt",
  "SchachTelecomCallService.kt",
  "SchachCallMessagingService.kt",
  "SchachIncomingCallActivity.kt",
  "SchachCallTaskService.kt",
  "SchachNativeCallsModule.kt",
];
const MARKER = "// T030 native call delivery (plugins/withNativeCalls.js)";

function kotlinPackage(pkg) {
  if (!pkg || !/^[a-zA-Z_][\w]*(\.[a-zA-Z_][\w]*)+$/.test(pkg)) throw new Error("Set a valid android.package before generating the native call bridge.");
  const hard = new Set("as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while".split(" "));
  return pkg.split(".").map((s) => (hard.has(s) ? "`" + s + "`" : s)).join(".");
}

function upsert(list, match, entry) {
  if (!list.some(match)) list.push(entry);
}

/** Pure manifest change (exported for tests). */
function applyManifest(manifest) {
  const root = manifest.manifest;
  root.$ = root.$ || {};
  root.$["xmlns:tools"] = root.$["xmlns:tools"] || "http://schemas.android.com/tools";
  root["uses-permission"] = root["uses-permission"] || [];
  for (const name of PERMISSIONS) upsert(root["uses-permission"], (p) => p.$["android:name"] === name, { $: { "android:name": name } });
  root["uses-feature"] = root["uses-feature"] || [];
  upsert(root["uses-feature"], (f) => f.$["android:name"] === "android.software.telecom", {
    $: { "android:name": "android.software.telecom", "android:required": "false" },
  });
  // core-telecom may declare a higher minSdk than the app; every use is
  // guarded by Build.VERSION.SDK_INT >= O (API 26) in NativeCallEngine.
  root["uses-sdk"] = root["uses-sdk"] || [{ $: {} }];
  const sdk = root["uses-sdk"][0].$;
  const overrides = new Set((sdk["tools:overrideLibrary"] || "").split(",").filter(Boolean));
  overrides.add("androidx.core.telecom");
  sdk["tools:overrideLibrary"] = [...overrides].join(",");
  const app = root.application[0];
  app.service = app.service || [];
  app.activity = app.activity || [];
  upsert(app.service, (s) => s.$["android:name"] === ".SchachTelecomCallService", {
    $: { "android:name": ".SchachTelecomCallService", "android:exported": "false", "android:foregroundServiceType": "phoneCall|microphone" },
  });
  upsert(app.service, (s) => s.$["android:name"] === ".SchachCallMessagingService", {
    $: { "android:name": ".SchachCallMessagingService", "android:exported": "false" },
    "intent-filter": [{ $: { "android:priority": "1" }, action: [{ $: { "android:name": "com.google.firebase.MESSAGING_EVENT" } }] }],
  });
  upsert(app.service, (s) => s.$["android:name"] === ".SchachCallTaskService", {
    $: { "android:name": ".SchachCallTaskService", "android:exported": "false" },
  });
  upsert(app.activity, (a) => a.$["android:name"] === ".SchachIncomingCallActivity", {
    $: {
      "android:name": ".SchachIncomingCallActivity",
      "android:exported": "false",
      "android:showWhenLocked": "true",
      "android:turnScreenOn": "true",
      "android:launchMode": "singleTop",
      "android:excludeFromRecents": "true",
      "android:taskAffinity": "",
      "android:theme": "@android:style/Theme.DeviceDefault.NoActionBar",
    },
  });
  return manifest;
}

/** Pure app/build.gradle change (exported for tests). */
function applyGradle(contents) {
  if (contents.includes(MARKER)) return contents;
  const marker = /\ndependencies\s*\{\n/;
  if (!marker.test(contents)) throw new Error("Unsupported generated app/build.gradle; verify the dependencies block.");
  return contents.replace(marker, (m) => m + "    " + MARKER + "\n" + DEPENDENCIES.map((d) => "    " + d + "\n").join(""));
}

/** Pure MainApplication change (exported for tests). */
function applyMainApplication(contents) {
  if (contents.includes("add(SchachNativeCallsPackage())")) return contents;
  const marker = "PackageList(this).packages.apply {";
  if (!contents.includes(marker)) throw new Error("Unsupported generated MainApplication; verify React Native package registration.");
  return contents.replace(marker, marker + "\n          add(SchachNativeCallsPackage())");
}

/** The Kotlin sources for android.package (exported for tests). */
function renderTemplates(pkg) {
  const name = kotlinPackage(pkg);
  const out = {};
  for (const file of TEMPLATES) {
    // Line endings are normalized: a Windows checkout must render the same file.
    const source = fs.readFileSync(path.join(__dirname, "nativeCalls", "android", file), "utf8").replace(/\r\n/g, "\n");
    out[file] = source.replace(/^package __PACKAGE__$/m, "package " + name);
  }
  return out;
}

const withNativeCalls = (config) => {
  const pkg = config.android && config.android.package;
  kotlinPackage(pkg);
  config = withAndroidManifest(config, (c) => {
    applyManifest(c.modResults);
    return c;
  });
  config = withAppBuildGradle(config, (c) => {
    c.modResults.contents = applyGradle(c.modResults.contents);
    return c;
  });
  config = withMainApplication(config, (c) => {
    c.modResults.contents = applyMainApplication(c.modResults.contents);
    return c;
  });
  return withDangerousMod(config, [
    "android",
    async (c) => {
      const target = path.join(c.modRequest.platformProjectRoot, "app/src/main/java", ...pkg.split("."));
      await fs.promises.mkdir(target, { recursive: true });
      for (const [file, source] of Object.entries(renderTemplates(pkg))) await fs.promises.writeFile(path.join(target, file), source);
      return c;
    },
  ]);
};

module.exports = withNativeCalls;
module.exports.applyManifest = applyManifest;
module.exports.applyGradle = applyGradle;
module.exports.applyMainApplication = applyMainApplication;
module.exports.renderTemplates = renderTemplates;
module.exports.DEPENDENCIES = DEPENDENCIES;
module.exports.PERMISSIONS = PERMISSIONS;
