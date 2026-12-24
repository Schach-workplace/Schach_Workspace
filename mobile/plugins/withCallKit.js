// T031: iOS CallKit and PushKit build configuration, applied by Expo prebuild.
// The native code is the local Expo module in modules/schach-callkit
// (autolinked); this plugin only adds what the app target needs:
// - UIBackgroundModes "voip" (PushKit delivery; "audio" is already set), and
// - the push entitlement (aps-environment), which PushKit VoIP pushes use, and
// - the helmet for the button of this app on the iPhone call screen (M10-T10).
// It never writes keys, certificates or team identifiers.
const { withDangerousMod, withEntitlementsPlist, withInfoPlist } = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

// The iPhone uses only the shape of this picture and draws it in white.
// SchachCallKitController.swift loads it by this name.
const CALL_ICON = 'CallKitIcon';
const CALL_ICON_SOURCE = 'assets/opening/splash-mark.png';

async function writeCallIcon(projectRoot, appFolder) {
  const folder = path.join(appFolder, 'Images.xcassets', `${CALL_ICON}.imageset`);
  await fs.mkdir(folder, { recursive: true });
  await fs.copyFile(path.join(projectRoot, CALL_ICON_SOURCE), path.join(folder, 'icon.png'));
  const contents = { images: [{ filename: 'icon.png', idiom: 'universal' }], info: { author: 'expo', version: 1 } };
  await fs.writeFile(path.join(folder, 'Contents.json'), JSON.stringify(contents, null, 2));
}

function addVoipBackgroundMode(infoPlist) {
  const modes = Array.isArray(infoPlist.UIBackgroundModes) ? [...infoPlist.UIBackgroundModes] : [];
  for (const mode of ['audio', 'voip']) if (!modes.includes(mode)) modes.push(mode);
  return { ...infoPlist, UIBackgroundModes: modes };
}

// EAS signs release builds with the production environment; a development
// build keeps "development". An existing value (expo-notifications) wins.
function addPushEntitlement(entitlements) {
  if (entitlements['aps-environment']) return entitlements;
  return { ...entitlements, 'aps-environment': 'development' };
}

const withCallKit = (config) => {
  config = withInfoPlist(config, (c) => {
    c.modResults = addVoipBackgroundMode(c.modResults);
    return c;
  });
  config = withEntitlementsPlist(config, (c) => {
    c.modResults = addPushEntitlement(c.modResults);
    return c;
  });
  return withDangerousMod(config, [
    'ios',
    async (c) => {
      const { projectRoot, platformProjectRoot, projectName } = c.modRequest;
      await writeCallIcon(projectRoot, path.join(platformProjectRoot, projectName));
      return c;
    },
  ]);
};

module.exports = withCallKit;
module.exports.CALL_ICON = CALL_ICON;
module.exports.writeCallIcon = writeCallIcon;
module.exports.addVoipBackgroundMode = addVoipBackgroundMode;
module.exports.addPushEntitlement = addPushEntitlement;
