import type { ConfigContext, ExpoConfig } from "expo/config";
import { stagingOrigin } from "./src/stagingOrigin";

// One neutral "Workspace" client serves every company on the shared server.
// The build number comes from the release (WORKPLACE_VERSION_CODE, see
// docs/deploy/MOBILE_RELEASE.md). EAS counts its own builds remotely
// (cli.appVersionSource "remote" in eas.json).
const buildNumber = process.env.WORKPLACE_VERSION_CODE;
const store = process.env.EAS_BUILD_PROFILE === "production";
const staging = process.env.EXPO_PUBLIC_STAGING_BUILD === "1";
const serverOrigin = staging
  ? stagingOrigin(process.env.EXPO_PUBLIC_STAGING_SERVER_URL)
  : process.env.EXPO_PUBLIC_SERVER_URL;
if (store && (staging || serverOrigin !== "https://work.schachengineers.com")) {
  throw new Error("Production requires the Workspace HTTPS server and production app identifiers.");
}
const appId = staging ? "com.schachengineers.workspace.staging" : "com.schachengineers.workspace";
const charcoal = "#222527"; // The first page has the same colour, so there is no white flash.
const camera =
  "Capture task evidence and expense receipts, share chat photos and join company video calls.";
const microphone = "Send voice notes and join company calls.";

// EAS file environment variable (secret) holding the path to google-services.json
// for FCM. Optional so local and preview builds without Firebase still resolve.
const googleServicesFile = (staging ? process.env.STAGING_GOOGLE_SERVICES_JSON : process.env.GOOGLE_SERVICES_JSON) || undefined;

if (store && process.env.EAS_BUILD_PLATFORM === "android" && !googleServicesFile) {
  throw new Error("Android production builds require the GOOGLE_SERVICES_JSON file on the build worker.");
}

// Enable only after this server publishes both signing associations for
// /access-link. Never capture the website root (all workspace hash routes).
function accessLinkHost() {
  if (process.env.EXPO_PUBLIC_ACCESS_LINKS !== "1") return "";
  const server = new URL(serverOrigin ?? "");
  if (server.protocol !== "https:" || server.port || server.pathname !== "/" ||
    server.username || server.password || server.search || server.hash)
    throw new Error("Access links need an HTTPS Workspace origin.");
  return server.hostname;
}
const accessHost = accessLinkHost();

// expo-splash-screen owns the native splash. It is only configured
// once the package is installed (`npx expo install expo-splash-screen`).
function installed(name: string) {
  try {
    require.resolve(name + "/package.json");
    return true;
  } catch {
    return false;
  }
}
const splash: NonNullable<ExpoConfig["plugins"]> = installed(
  "expo-splash-screen",
)
  ? [
      [
        "expo-splash-screen",
        {
          // The mark and the name of the app, no company. AppMark in features/look shows the same file in the same size.
          // Android 12 and newer changes it to the open company (modules/schach-splash-look).
          image: "./assets/look/splash-workspace.png",
          imageWidth: 160,
          resizeMode: "contain",
          backgroundColor: charcoal,
        },
      ],
    ]
  : [];

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  // The visible name only (D-NOTIF-05). The identifiers keep the old word, so updates keep working.
  name: staging ? "Workspace Staging" : "Workspace",
  slug: "workspace",
  owner: "nishantjaiswals-team",
  extra: {
    ...config.extra,
    eas: {
      ...config.extra?.eas,
      projectId: "84ab66ee-3a5a-487b-8612-12fac0454b1c",
    },
  },
  version: "1.0.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "light",
  scheme: staging ? "workspace-staging" : "workspace",
  ios: {
    ...(buildNumber ? { buildNumber } : {}),
    ...(accessHost ? { associatedDomains: ["applinks:" + accessHost] } : {}),
    supportsTablet: true,
    bundleIdentifier: appId,
    infoPlist: {
      ...(store ? { NSAppTransportSecurity: { NSAllowsArbitraryLoads: false } } : {}),
      NSMicrophoneUsageDescription: microphone,
      NSCameraUsageDescription: camera,
      UIBackgroundModes: ["audio", "remote-notification"],
      // Only standard HTTPS/TLS and WebRTC encryption (exempt), so App Store
      // uploads do not stop for the export-compliance question.
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    ...(buildNumber ? { versionCode: Number(buildNumber) } : {}),
    // Behind all pages. Before the first page is drawn, the phone shows this and not its own grey
    backgroundColor: "#222527",
    ...(accessHost ? { intentFilters: [{
      action: "VIEW", autoVerify: true, category: ["BROWSABLE", "DEFAULT"],
      data: [{ scheme: "https", host: accessHost, path: "/access-link" }],
    }] } : {}),
    package: appId,
    // Incoming calls use Telecom and a notification, never a draw-over-apps window.
    ...(store ? { blockedPermissions: ["android.permission.SYSTEM_ALERT_WINDOW"] } : {}),
    ...(googleServicesFile ? { googleServicesFile } : {}),
    adaptiveIcon: {
      backgroundColor: "#222527",
      foregroundImage: "./assets/android-icon-foreground.png",
      backgroundImage: "./assets/android-icon-background.png",
      monochromeImage: "./assets/android-icon-monochrome.png",
    },
    predictiveBackGestureEnabled: false,
    permissions: [
      "RECORD_AUDIO",
      "CAMERA",
      "MODIFY_AUDIO_SETTINGS",
      "BLUETOOTH_CONNECT",
      "FOREGROUND_SERVICE",
      "FOREGROUND_SERVICE_MICROPHONE",
      "FOREGROUND_SERVICE_MEDIA_PLAYBACK",
      "FOREGROUND_SERVICE_MEDIA_PROJECTION",
    ],
  },
  web: {
    favicon: "./assets/favicon.png",
  },
  plugins: [
    ["expo-dev-client", { toolsButton: false, ...(store ? { addGeneratedScheme: false } : {}) }],
    ["expo-status-bar", { style: "dark" }],
    ["expo-secure-store", { configureAndroidBackup: true }],
    [
      "expo-notifications",
      {
        // Internal channel id; renaming it would orphan existing channels.
        defaultChannel: "schach-updates",
      },
    ],
    [
      "@livekit/react-native-expo-plugin",
      {
        android: {
          audioType: "communication",
          enableScreenShareService: true,
        },
      },
    ],
    [
      "@config-plugins/react-native-webrtc",
      { cameraPermission: camera, microphonePermission: microphone },
    ],
    "expo-router",
    [
      "expo-audio",
      { enableBackgroundRecording: false, enableBackgroundPlayback: true },
    ],
    "expo-sharing",
    "expo-asset",
    "expo-image",
    "./plugins/withCallService",
    // M10-T11: the iPhone helper that puts names and words into an alert. Expo changes the Xcode project in
    // reverse order, so this target comes after the one of withScreenShare, as in the test of the plugin.
    "./plugins/withAlertContent",
    // T032.02: screen sharing (Android projection checks, iOS broadcast extension).
    "./plugins/withScreenShare",
    // T030: Android native call delivery (Telecom, FCM data messages).
    "./plugins/withNativeCalls",
    // T031: iOS VoIP background mode and push entitlement for CallKit/PushKit.
    "./plugins/withCallKit",
    "@react-native-community/datetimepicker",
    [
      "expo-image-picker",
      {
        cameraPermission: camera,
        photosPermission:
          "Choose a photo explicitly for company chat, task evidence or expense receipts.",
        microphonePermission: microphone,
      },
    ],
    ...splash,
  ],
});
