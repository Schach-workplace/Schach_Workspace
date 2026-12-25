// Local, read-only release checks. Do not print environment values or the
// resolved Expo configuration. Those may contain build credentials and paths.
const { spawnSync } = require("node:child_process");
const { existsSync, readFileSync } = require("node:fs");
const { parseEnv } = require("node:util");
const profiles = require("../eas.json");
const pkg = require("../package.json");
const appId = "com.schachengineers.workspace";
const production = profiles.build.production;

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function main() {
  check(
    profiles.cli.appVersionSource === "remote" &&
      production.autoIncrement &&
      production.environment === "production" &&
      production.distribution === "store" &&
      production.android.buildType === "app-bundle" &&
      !production.developmentClient &&
      !production.ios?.simulator,
    "Expected store distribution, remote build numbers and an Android bundle.",
  );

  // The test build may talk to 127.0.0.1 without https (src/client.ts). The app for the store never.
  check(
    !process.env.EXPO_PUBLIC_QA_BUILD &&
      !Object.values(profiles.build).some((profile) => profile.env?.EXPO_PUBLIC_QA_BUILD),
    "EXPO_PUBLIC_QA_BUILD belongs only to the local test build.",
  );

  // Only take the Firebase path from the local developer file. Do not let
  // development origins override the EAS production profile.
  const file =
    process.env.GOOGLE_SERVICES_JSON ||
    (existsSync(".env.local") &&
      parseEnv(readFileSync(".env.local", "utf8")).GOOGLE_SERVICES_JSON);
  check(
    file,
    "Provide GOOGLE_SERVICES_JSON to check Android notification configuration.",
  );
  let firebase;
  try {
    firebase = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error("Cannot read the Android Firebase configuration.");
  }
  check(
    firebase?.client?.some(
      (client) =>
        client.client_info?.android_client_info?.package_name === appId,
    ),
    "Firebase has no client for the production Android package.",
  );

  const result = spawnSync(
    process.execPath,
    ["node_modules/expo/bin/cli", "config", "--type", "introspect", "--json"],
    {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      env: {
        ...process.env,
        ...production.env,
        GOOGLE_SERVICES_JSON: file,
        EXPO_NO_DOTENV: "1",
        EAS_BUILD_PROFILE: "production",
        EAS_BUILD_PLATFORM: "android",
      },
    },
  );
  check(
    result.status === 0,
    "Unable to resolve Expo production configuration. Check the profile and staging flags.",
  );
  const config = JSON.parse(result.stdout);
  check(
    config.ios.bundleIdentifier === appId &&
      config.android.package === appId &&
      config.scheme === "workspace" &&
      config.version === pkg.version &&
      config.extra.eas.projectId,
    "Unexpected app identity, version or EAS linkage.",
  );
  const png = readFileSync(config.icon);
  check(
    png.toString("ascii", 1, 4) === "PNG" &&
      png.readUInt32BE(16) === 1024 &&
      png.readUInt32BE(20) === 1024 &&
      png[25] === 2,
    "Expected a 1024px RGB store icon without alpha.",
  );

  const adaptive = config.android.adaptiveIcon;
  for (const path of [adaptive.foregroundImage, adaptive.monochromeImage, adaptive.backgroundImage, "./assets/splash-icon.png"]) {
    const layer = readFileSync(path);
    check(
      layer.toString("ascii", 1, 4) === "PNG" && layer.readUInt32BE(16) === 1024 &&
        layer.readUInt32BE(20) === 1024 && (path === adaptive.backgroundImage || layer[25] === 6),
      "Check the dimensions and transparency of the adaptive icon and splash layers.",
    );
  }
  check(pkg.dependencies["expo-print"] && pkg.dependencies["expo-splash-screen"],
    "Install the SDK-compatible print and splash modules before a release build.");

  const { ios, android } = config._internal.modResults;
  const permissions = android.manifest.manifest["uses-permission"].map(
    (item) => item.$,
  );
  const allows = (key) =>
    permissions.some(
      (item) =>
        item["android:name"] === "android.permission." + key &&
        item["tools:node"] !== "remove",
    );
  check(
    !allows("SYSTEM_ALERT_WINDOW") &&
      [
        "POST_NOTIFICATIONS",
        "CAMERA",
        "RECORD_AUDIO",
        "FOREGROUND_SERVICE_PHONE_CALL",
        "FOREGROUND_SERVICE_MEDIA_PROJECTION",
      ].every(allows),
    "Review the Android overlay, call and capture permissions.",
  );
  const versions = readFileSync(
    "node_modules/react-native/gradle/libs.versions.toml",
    "utf8",
  );
  const sdk = Number(/^targetSdk\s*=\s*"(\d+)"/m.exec(versions)?.[1]);
  check(sdk >= 36, "Verify the Android target SDK before Play submission.");

  const plist = ios.infoPlist;
  check(
    plist.NSAppTransportSecurity?.NSAllowsArbitraryLoads === false &&
      plist.NSCameraUsageDescription &&
      plist.NSMicrophoneUsageDescription &&
      plist.NSPhotoLibraryUsageDescription &&
      ["audio", "voip", "remote-notification"].every((mode) =>
        plist.UIBackgroundModes.includes(mode),
      ) &&
      ios.entitlements["aps-environment"],
    "Review iOS transport, permissions, background modes and push entitlement.",
  );
  const extension =
    config.extra.eas.build?.experimental?.ios?.appExtensions?.find(
      (item) => item.targetName === "WorkspaceScreenShare",
    );
  const hasGroup = (entitlements) =>
    entitlements?.["com.apple.security.application-groups"]?.includes(
      "group." + appId,
    );
  check(
    extension &&
      extension.bundleIdentifier === plist.RTCScreenSharingExtension &&
      extension.bundleIdentifier === appId + ".WorkspaceScreenShare" &&
      plist.RTCAppGroupIdentifier === "group." + appId &&
      hasGroup(ios.entitlements) &&
      hasGroup(extension.entitlements),
    "ReplayKit and app signing groups do not match.",
  );
  console.log(
    "PASS local store configuration, Firebase package, Android target default " +
      sdk +
      ", iOS permissions and ReplayKit.",
  );
  console.log(
    "Still required: verify EAS secrets, signed AAB and IPA, physical device tests and store records.",
  );
}

try {
  main();
} catch (error) {
  // Avoid printing paths, raw Expo output or JSON parser excerpts on failures.
  console.error(
    error.constructor === Error && !error.code
      ? error.message
      : "Could not read a store configuration input.",
  );
  process.exitCode = 1;
}
