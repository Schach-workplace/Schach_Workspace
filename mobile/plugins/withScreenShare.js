// T032.02 (Connect 2.0): native screen sharing for Workspace calls.
//
// Android: react-native-webrtc's MediaProjectionService (foreground service
// type mediaProjection) captures the screen after the system consent dialog;
// @livekit/react-native-expo-plugin enables it (enableScreenShareService).
// This plugin checks that it is enabled and that the manifest holds the
// FOREGROUND_SERVICE_MEDIA_PROJECTION permission, so a build without them
// fails at prebuild instead of crashing when someone shares.
//
// iOS: a ReplayKit broadcast upload extension ("WorkspaceScreenShare"),
// compatible with the LiveKit React Native SDK: the app and the extension
// share an App Group, the extension streams frames over a Unix socket in the
// group container, and Info.plist names both (RTCAppGroupIdentifier,
// RTCScreenSharingExtension). The extension sources live in
// plugins/screenShare/ios and are copied at prebuild.
//
// Kept apart from plugins/withCallService.js (T030/T031 own the call
// service, CallKit and telecom integration).
const {
  withAndroidManifest,
  withDangerousMod,
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
} = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

const EXTENSION_NAME = 'WorkspaceScreenShare';
const SOURCES = ['SampleHandler.swift', 'SocketConnection.swift', 'SampleUploader.swift'];
const PROJECTION_PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
];

/** Bundle id, App Group and extension id derived from the app's bundle id. */
function screenShareIdentifiers(bundleId, options = {}) {
  if (!bundleId || !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(bundleId))
    throw new Error('Set a valid ios.bundleIdentifier before configuring screen sharing.');
  const name = options.extensionName || EXTENSION_NAME;
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name)) throw new Error('The screen share extension name must be letters and digits.');
  return {
    name,
    appGroup: options.appGroup || `group.${bundleId}`,
    extensionBundleId: `${bundleId}.${name}`,
  };
}

/** Info.plist keys react-native-webrtc reads in the app. */
function applyAppInfoPlist(plist, ids) {
  return { ...plist, RTCAppGroupIdentifier: ids.appGroup, RTCScreenSharingExtension: ids.extensionBundleId };
}

function applyGroupEntitlement(entitlements, appGroup) {
  const key = 'com.apple.security.application-groups';
  const groups = Array.isArray(entitlements[key]) ? entitlements[key] : [];
  return { ...entitlements, [key]: groups.includes(appGroup) ? groups : [...groups, appGroup] };
}

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
}

/**
 * The extension's Info.plist. App Store Connect requires an extension's
 * CFBundleVersion (and short version) to match the app's: both come from the
 * app config (ios.buildNumber when set; EAS remote versioning writes the
 * build number into every target's Info.plist at build time, and the
 * fallback follows the extension target's CURRENT_PROJECT_VERSION, copied
 * from the app target in addExtensionTarget).
 */
function extensionInfoPlist(ids, version = '1.0.0', buildNumber) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key><string>Workplace</string>
  <key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key><string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key><string>${escapeXml(version)}</string>
  <key>CFBundleVersion</key><string>${buildNumber ? escapeXml(buildNumber) : '$(CURRENT_PROJECT_VERSION)'}</string>
  <key>RTCAppGroupIdentifier</key><string>${escapeXml(ids.appGroup)}</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.broadcast-services-upload</string>
    <key>NSExtensionPrincipalClass</key><string>$(PRODUCT_MODULE_NAME).SampleHandler</string>
    <key>RPBroadcastProcessMode</key><string>RPBroadcastProcessModeSampleBuffer</string>
  </dict>
</dict>
</plist>
`;
}

function extensionEntitlements(ids) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.application-groups</key>
  <array><string>${escapeXml(ids.appGroup)}</string></array>
</dict>
</plist>
`;
}

/** Fails the build when LiveKit's MediaProjection service is not enabled. */
function assertAndroidProjection(config) {
  const entry = (config.plugins || []).find(
    (plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === '@livekit/react-native-expo-plugin',
  );
  const options = Array.isArray(entry) ? entry[1] : undefined;
  if (options?.android?.enableScreenShareService !== true)
    throw new Error(
      'Screen sharing on Android needs @livekit/react-native-expo-plugin with android.enableScreenShareService: true.',
    );
}

function applyAndroidPermissions(manifest) {
  const root = manifest.manifest;
  root['uses-permission'] ??= [];
  for (const name of PROJECTION_PERMISSIONS) {
    if (!root['uses-permission'].some((item) => item.$?.['android:name'] === name))
      root['uses-permission'].push({ $: { 'android:name': name } });
  }
  return manifest;
}

/** EAS must provision the extension too (credentials and App Group). */
function applyEasExtension(config, ids) {
  const extra = config.extra ?? {};
  const eas = extra.eas ?? {};
  const build = eas.build ?? {};
  const experimental = build.experimental ?? {};
  const ios = experimental.ios ?? {};
  const extensions = (ios.appExtensions ?? []).filter((item) => item.targetName !== ids.name);
  extensions.push({
    targetName: ids.name,
    bundleIdentifier: ids.extensionBundleId,
    entitlements: { 'com.apple.security.application-groups': [ids.appGroup] },
  });
  return {
    ...config,
    extra: { ...extra, eas: { ...eas, build: { ...build, experimental: { ...experimental, ios: { ...ios, appExtensions: extensions } } } } },
  };
}

function quoted(value) {
  return `"${value}"`;
}

/** The app target's CURRENT_PROJECT_VERSION (the build number Xcode uses for the app). */
function appProjectVersion(project) {
  const configurations = project.pbxXCBuildConfigurationSection();
  for (const [, target] of Object.entries(project.pbxNativeTargetSection())) {
    if (typeof target !== 'object' || !target.productType?.includes('com.apple.product-type.application')) continue;
    const list = project.pbxXCConfigurationList()[target.buildConfigurationList];
    for (const ref of list?.buildConfigurations ?? []) {
      const value = configurations[ref.value]?.buildSettings?.CURRENT_PROJECT_VERSION;
      if (value !== undefined && value !== null && value !== '') return String(value);
    }
  }
  return undefined;
}

/** Adds the extension target to the Xcode project once (idempotent). */
function addExtensionTarget(project, ids, deploymentTarget, versions = {}) {
  if (project.pbxTargetByName(ids.name) || project.pbxTargetByName(quoted(ids.name))) return project;
  // The xcode library expects these sections to exist (a new project may lack some).
  const objects = project.hash.project.objects;
  for (const section of [
    'PBXBuildFile',
    'PBXFileReference',
    'PBXTargetDependency',
    'PBXContainerItemProxy',
    'PBXCopyFilesBuildPhase',
    'PBXSourcesBuildPhase',
    'PBXResourcesBuildPhase',
    'PBXFrameworksBuildPhase',
  ])
    objects[section] ??= {};
  const group = project.addPbxGroup([...SOURCES, 'Info.plist', `${ids.name}.entitlements`], ids.name, ids.name);
  project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
  const target = project.addTarget(ids.name, 'app_extension', ids.name, ids.extensionBundleId);
  project.addBuildPhase(SOURCES, 'PBXSourcesBuildPhase', 'Sources', target.uuid);
  project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', target.uuid);
  project.addBuildPhase(['ReplayKit.framework'], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);
  const configurations = project.pbxXCBuildConfigurationSection();
  // The extension's versions follow the app's (required for App Store upload).
  const build = String(versions.buildNumber || appProjectVersion(project) || '1');
  const marketing = String(versions.version || '1.0');
  const listId = target.pbxNativeTarget.buildConfigurationList;
  const list = project.pbxXCConfigurationList()[listId];
  for (const ref of list.buildConfigurations) {
    const settings = configurations[ref.value].buildSettings;
    Object.assign(settings, {
      INFOPLIST_FILE: quoted(`${ids.name}/Info.plist`),
      CODE_SIGN_ENTITLEMENTS: quoted(`${ids.name}/${ids.name}.entitlements`),
      PRODUCT_BUNDLE_IDENTIFIER: quoted(ids.extensionBundleId),
      PRODUCT_NAME: quoted('$(TARGET_NAME)'),
      SWIFT_VERSION: '5.0',
      IPHONEOS_DEPLOYMENT_TARGET: deploymentTarget,
      TARGETED_DEVICE_FAMILY: quoted('1,2'),
      CODE_SIGN_STYLE: 'Automatic',
      SKIP_INSTALL: 'YES',
      APPLICATION_EXTENSION_API_ONLY: 'YES',
      MARKETING_VERSION: marketing,
      CURRENT_PROJECT_VERSION: build,
    });
  }
  return project;
}

const withScreenShare = (config, options = {}) => {
  const ids = screenShareIdentifiers(config.ios?.bundleIdentifier, options);
  assertAndroidProjection(config);
  config = withAndroidManifest(config, (c) => {
    applyAndroidPermissions(c.modResults);
    return c;
  });
  config = applyEasExtension(config, ids);
  config = withInfoPlist(config, (c) => {
    c.modResults = applyAppInfoPlist(c.modResults, ids);
    return c;
  });
  config = withEntitlementsPlist(config, (c) => {
    c.modResults = applyGroupEntitlement(c.modResults, ids.appGroup);
    return c;
  });
  config = withDangerousMod(config, [
    'ios',
    async (c) => {
      const target = path.join(c.modRequest.platformProjectRoot, ids.name);
      await fs.mkdir(target, { recursive: true });
      for (const file of SOURCES)
        await fs.copyFile(path.join(__dirname, 'screenShare', 'ios', file), path.join(target, file));
      await fs.writeFile(path.join(target, 'Info.plist'), extensionInfoPlist(ids, c.version, c.ios?.buildNumber));
      await fs.writeFile(path.join(target, `${ids.name}.entitlements`), extensionEntitlements(ids));
      return c;
    },
  ]);
  return withXcodeProject(config, (c) => {
    addExtensionTarget(c.modResults, ids, options.deploymentTarget || '16.4', {
      version: c.version,
      buildNumber: c.ios?.buildNumber,
    });
    return c;
  });
};

module.exports = withScreenShare;
module.exports.helpers = {
  EXTENSION_NAME,
  SOURCES,
  screenShareIdentifiers,
  applyAppInfoPlist,
  applyGroupEntitlement,
  extensionInfoPlist,
  extensionEntitlements,
  assertAndroidProjection,
  applyAndroidPermissions,
  applyEasExtension,
  addExtensionTarget,
};
