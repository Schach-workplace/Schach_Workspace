// Only for looking at the app in a browser on this computer (start.ps1 in this folder). Never part of a build.
// The browser has no locked store, so the sign-in of the test person is kept for this tab only.
const path = require("node:path");
const mobile = path.resolve(__dirname, "../../../mobile");
const config = require(path.join(mobile, "metro.config.js"));
if (process.env.NODE_ENV === "production") throw new Error("The preview settings are not for a release.");
const resolve = config.resolver.resolveRequest;
config.watchFolders = [...config.watchFolders, __dirname];
config.resolver.resolveRequest = (context, name, platform) => {
  if (platform === "web" && name === "expo-secure-store")
    return { type: "sourceFile", filePath: path.join(__dirname, "secure-store.js") };
  return (resolve ?? context.resolveRequest)(context, name, platform);
};
module.exports = config;
