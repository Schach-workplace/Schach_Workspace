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
// - CallLook, SchachLockedCallActivity: the look of the call pages, and the page of a call that was answered
//   while the phone is locked (M10-T07, M10-T08).
// - SchachAlerts, SchachAlertActivity, SchachAlertActionReceiver: alerts with words and buttons (M10-T09).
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
  "SchachRinger.kt",
  "SchachTelecomCallService.kt",
  "SchachCallMessagingService.kt",
  "SchachIncomingCallActivity.kt",
  "SchachCallTaskService.kt",
  "SchachNativeCallsModule.kt",
  "CallLook.kt",
  "SchachLockedCallActivity.kt",
  "SchachAlerts.kt",
  "SchachAlertActionReceiver.kt",
];
// M10-T07: the font of the design, as Android names its files.
const FONT_PACKAGE = "@expo-google-fonts/atkinson-hyperlegible-next";
const FONTS = {
  "schach_regular.ttf": "400Regular/AtkinsonHyperlegibleNext_400Regular.ttf",
  "schach_bold.ttf": "700Bold/AtkinsonHyperlegibleNext_700Bold.ttf",
  "schach_extrabold.ttf": "800ExtraBold/AtkinsonHyperlegibleNext_800ExtraBold.ttf",
};
// The icons of the design (Lucide) as paths of a 24 x 24 picture; a rectangle or a circle is written as a path.
const PHONE =
  "M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384";
const ICONS = {
  schach_ic_phone: [PHONE],
  schach_ic_phone_off: [
    "M10.1 13.9a14 14 0 0 0 3.732 2.668 1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2 18 18 0 0 1-12.728-5.272",
    "M22 2 2 22",
    "M4.76 13.582A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 .244.473",
  ],
  schach_ic_missed: ["m16 2 6 6", "m22 2-6 6", PHONE],
  schach_ic_meeting: ["M2 3h20", "M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3", "m7 21 5-5 5 5"],
  schach_ic_person: ["M12 3a5 5 0 0 1 0 10a5 5 0 0 1 0-10z", "M20 21a8 8 0 0 0-16 0"],
  schach_ic_video: [
    "m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5",
    "M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z",
  ],
  schach_ic_message: [
    "M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z",
  ],
  schach_ic_group: [
    "M10 12h4",
    "M10 8h4",
    "M14 21v-3a2 2 0 0 0-4 0v3",
    "M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2",
    "M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16",
  ],
  schach_ic_mic: ["M12 19v3", "M19 10v2a7 7 0 0 1-14 0v-2", "M12 2a3 3 0 0 1 3 3v7a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3z"],
  schach_ic_mic_off: [
    "M12 19v3",
    "M15 9.34V5a3 3 0 0 0-5.68-1.33",
    "M16.95 16.95A7 7 0 0 1 5 12v-2",
    "M18.89 13.23A7 7 0 0 0 19 12v-2",
    "m2 2 20 20",
    "M9 9v3a3 3 0 0 0 5.12 2.12",
  ],
  schach_ic_speaker: [
    "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z",
    "M16 9a5 5 0 0 1 0 6",
    "M19.364 18.364a9 9 0 0 0 0-12.728",
  ],
  schach_ic_unlock: [
    "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z",
    "M7 11V7a5 5 0 0 1 9.9-1",
  ],
};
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
  // M10-T08: a voice call that was answered while the phone is locked. Only this page is over the lock.
  upsert(app.activity, (a) => a.$["android:name"] === ".SchachLockedCallActivity", {
    $: {
      "android:name": ".SchachLockedCallActivity",
      "android:exported": "false",
      "android:showWhenLocked": "true",
      "android:turnScreenOn": "true",
      "android:launchMode": "singleTop",
      "android:excludeFromRecents": "true",
      "android:taskAffinity": "",
      "android:theme": "@android:style/Theme.DeviceDefault.NoActionBar",
    },
  });
  // M10-T09: a tap on an alert asks to unlock and then opens the app. It is never over the lock.
  upsert(app.activity, (a) => a.$["android:name"] === ".SchachAlertActivity", {
    $: {
      "android:name": ".SchachAlertActivity",
      "android:exported": "false",
      "android:excludeFromRecents": "true",
      "android:taskAffinity": "",
      "android:theme": "@android:style/Theme.Translucent.NoTitleBar",
    },
  });
  app.receiver = app.receiver || [];
  upsert(app.receiver, (r) => r.$["android:name"] === ".SchachAlertActionReceiver", {
    $: { "android:name": ".SchachAlertActionReceiver", "android:exported": "false" },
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

const vector = (paths) =>
  [
    '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">',
    ...paths.map(
      (d) =>
        `  <path android:pathData="${d}" android:strokeColor="#FFFFFFFF" android:strokeWidth="2" android:strokeLineCap="round" android:strokeLineJoin="round" />`,
    ),
    "</vector>",
    "",
  ].join("\n");

/** The page, the font, the icons and the helmet: file below res/ → its content (exported for tests). */
function renderResources() {
  const fonts = path.dirname(require.resolve(FONT_PACKAGE));
  const out = {
    "layout/schach_incoming_call.xml": fs.readFileSync(path.join(__dirname, "nativeCalls", "android", "res", "schach_incoming_call.xml")),
    "drawable-nodpi/schach_mark.png": fs.readFileSync(path.join(__dirname, "..", "assets", "opening", "splash-mark.png")),
  };
  for (const [name, file] of Object.entries(FONTS)) out["font/" + name] = fs.readFileSync(path.join(fonts, file));
  for (const [name, paths] of Object.entries(ICONS)) out[`drawable/${name}.xml`] = vector(paths);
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
      for (const [file, content] of Object.entries(renderResources())) {
        const place = path.join(c.modRequest.platformProjectRoot, "app/src/main/res", file);
        await fs.promises.mkdir(path.dirname(place), { recursive: true });
        await fs.promises.writeFile(place, content);
      }
      return c;
    },
  ]);
};

module.exports = withNativeCalls;
module.exports.applyManifest = applyManifest;
module.exports.applyGradle = applyGradle;
module.exports.applyMainApplication = applyMainApplication;
module.exports.renderTemplates = renderTemplates;
module.exports.renderResources = renderResources;
module.exports.DEPENDENCIES = DEPENDENCIES;
module.exports.PERMISSIONS = PERMISSIONS;
