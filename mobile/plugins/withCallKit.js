// T031: iOS CallKit and PushKit build configuration, applied by Expo prebuild.
// The native code is the local Expo module in modules/schach-callkit
// (autolinked); this plugin only adds what the app target needs:
// - UIBackgroundModes "voip" (PushKit delivery; "audio" is already set), and
// - the push entitlement (aps-environment), which PushKit VoIP pushes use.
// It never writes keys, certificates or team identifiers.
const { withEntitlementsPlist, withInfoPlist } = require('expo/config-plugins');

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
  return withEntitlementsPlist(config, (c) => {
    c.modResults = addPushEntitlement(c.modResults);
    return c;
  });
};

module.exports = withCallKit;
module.exports.addVoipBackgroundMode = addVoipBackgroundMode;
module.exports.addPushEntitlement = addPushEntitlement;
