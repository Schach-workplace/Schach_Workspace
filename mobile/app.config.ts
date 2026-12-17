import type { ConfigContext, ExpoConfig } from "expo/config";

// One neutral "Workspace" client serves every company on the shared server.
// Build numbers (ios.buildNumber / android.versionCode) are managed remotely
// by EAS (cli.appVersionSource "remote" in eas.json), so they are not set here.
const appId = "com.schachengineers.workspace";
const background = "#f7f6f2"; // Matches the first native workspace frame.
const camera =
  "Capture task evidence and expense receipts, share chat photos and join company video calls.";
const microphone = "Send voice notes and join company calls.";

// EAS file environment variable (secret) holding the path to google-services.json
// for FCM. Optional so local and preview builds without Firebase still resolve.
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON || undefined;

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
          image: "./assets/splash-icon.png",
          imageWidth: 200,
          resizeMode: "contain",
          backgroundColor: background,
        },
      ],
    ]
  : [];

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Workspace",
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
  scheme: "workspace",
  ios: {
    supportsTablet: true,
    bundleIdentifier: appId,
    infoPlist: {
      NSMicrophoneUsageDescription: microphone,
      NSCameraUsageDescription: camera,
      UIBackgroundModes: ["audio", "remote-notification"],
      // Only standard HTTPS/TLS and WebRTC encryption (exempt), so App Store
      // uploads do not stop for the export-compliance question.
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: appId,
    ...(googleServicesFile ? { googleServicesFile } : {}),
    adaptiveIcon: {
      backgroundColor: background,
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
    ["expo-dev-client", { toolsButton: false }],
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
