// M10-T11: the iPhone helper that puts names and words into an alert (a
// notification service extension), applied by Expo prebuild. The source is
// plugins/alertContent/ios/NotificationService.swift.
//
// The helper has its own app number, <app>.AlertContent, which the Apple
// account of the company must know (EAS creates it at the first signed build).
// It reads the sign-in from the keychain group of the app itself, so nothing
// is copied and the entitlements of the app do not change.
const { withDangerousMod, withXcodeProject } = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

const NAME = 'AlertContent';
const SOURCE = 'NotificationService.swift';
const KEYCHAIN_GROUPS = 'keychain-access-groups';

function alertContentIdentifiers(bundleId) {
  if (!bundleId || !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(bundleId))
    throw new Error('Set a valid ios.bundleIdentifier before configuring the alert helper.');
  return { extensionBundleId: `${bundleId}.${NAME}`, keychainGroup: `$(AppIdentifierPrefix)${bundleId}` };
}

function plist(body) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${body}
</dict>
</plist>
`;
}

/** Both versions follow the app: App Store Connect wants the same numbers. */
function extensionInfoPlist() {
  return plist(`  <key>CFBundleDevelopmentRegion</key><string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key><string>Workplace</string>
  <key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key><string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key><string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key><string>$(CURRENT_PROJECT_VERSION)</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.usernotifications.service</string>
    <key>NSExtensionPrincipalClass</key><string>$(PRODUCT_MODULE_NAME).NotificationService</string>
  </dict>`);
}

function extensionEntitlements(ids) {
  return plist(`  <key>${KEYCHAIN_GROUPS}</key>
  <array><string>${ids.keychainGroup}</string></array>`);
}

/** EAS must sign the helper too. */
function applyEasExtension(config, ids) {
  const eas = config.extra?.eas ?? {};
  const ios = eas.build?.experimental?.ios ?? {};
  const appExtensions = [
    ...(ios.appExtensions ?? []).filter((item) => item.targetName !== NAME),
    { targetName: NAME, bundleIdentifier: ids.extensionBundleId, entitlements: { [KEYCHAIN_GROUPS]: [ids.keychainGroup] } },
  ];
  const experimental = { ...eas.build?.experimental, ios: { ...ios, appExtensions } };
  return { ...config, extra: { ...config.extra, eas: { ...eas, build: { ...eas.build, experimental } } } };
}

/** The build number of the app target. */
function appBuildNumber(project) {
  const app = Object.values(project.pbxNativeTargetSection()).find(
    (target) => typeof target === 'object' && target.productType?.includes('com.apple.product-type.application'),
  );
  const list = app && project.pbxXCConfigurationList()[app.buildConfigurationList];
  for (const { value } of list?.buildConfigurations ?? []) {
    const number = project.pbxXCBuildConfigurationSection()[value]?.buildSettings?.CURRENT_PROJECT_VERSION;
    if (number) return String(number);
  }
  return '1';
}

/** Adds the helper to the Xcode project once. */
function addExtensionTarget(project, ids, { version, buildNumber } = {}) {
  if (project.pbxTargetByName(NAME) || project.pbxTargetByName(`"${NAME}"`)) return project;
  const objects = project.hash.project.objects;
  for (const section of ['PBXBuildFile', 'PBXFileReference', 'PBXTargetDependency', 'PBXContainerItemProxy',
    'PBXCopyFilesBuildPhase', 'PBXSourcesBuildPhase', 'PBXResourcesBuildPhase', 'PBXFrameworksBuildPhase'])
    objects[section] ??= {};
  const build = String(buildNumber || appBuildNumber(project));
  // Only the source: the group of WorkspaceScreenShare already has an Info.plist, and the library would share it.
  const group = project.addPbxGroup([SOURCE], NAME, NAME);
  project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
  const target = project.addTarget(NAME, 'app_extension', NAME, ids.extensionBundleId);
  project.addBuildPhase([SOURCE], 'PBXSourcesBuildPhase', 'Sources', target.uuid);
  project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', target.uuid);
  project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);
  const list = project.pbxXCConfigurationList()[target.pbxNativeTarget.buildConfigurationList];
  for (const { value } of list.buildConfigurations)
    Object.assign(project.pbxXCBuildConfigurationSection()[value].buildSettings, {
      INFOPLIST_FILE: `"${NAME}/Info.plist"`,
      CODE_SIGN_ENTITLEMENTS: `"${NAME}/${NAME}.entitlements"`,
      PRODUCT_BUNDLE_IDENTIFIER: `"${ids.extensionBundleId}"`,
      PRODUCT_NAME: '"$(TARGET_NAME)"',
      SWIFT_VERSION: '5.0',
      IPHONEOS_DEPLOYMENT_TARGET: '16.4',
      TARGETED_DEVICE_FAMILY: '"1,2"',
      CODE_SIGN_STYLE: 'Automatic',
      SKIP_INSTALL: 'YES',
      APPLICATION_EXTENSION_API_ONLY: 'YES',
      MARKETING_VERSION: String(version || '1.0'),
      CURRENT_PROJECT_VERSION: build,
    });
  return project;
}

const withAlertContent = (config) => {
  const ids = alertContentIdentifiers(config.ios?.bundleIdentifier);
  config = applyEasExtension(config, ids);
  config = withDangerousMod(config, [
    'ios',
    async (c) => {
      const target = path.join(c.modRequest.platformProjectRoot, NAME);
      await fs.mkdir(target, { recursive: true });
      await fs.copyFile(path.join(__dirname, 'alertContent', 'ios', SOURCE), path.join(target, SOURCE));
      await fs.writeFile(path.join(target, 'Info.plist'), extensionInfoPlist());
      await fs.writeFile(path.join(target, `${NAME}.entitlements`), extensionEntitlements(ids));
      return c;
    },
  ]);
  return withXcodeProject(config, (c) => {
    addExtensionTarget(c.modResults, ids, { version: c.version, buildNumber: c.ios?.buildNumber });
    return c;
  });
};

module.exports = withAlertContent;
module.exports.helpers = { alertContentIdentifiers, extensionInfoPlist, extensionEntitlements, applyEasExtension, addExtensionTarget };
