// Only for build-android.ps1 -Standalone: leaves the Expo launcher and its menu out of the copy in D:\\wm.
// node no-launcher.cjs <package.json of the copy>
const fs = require("node:fs");
const path = require("node:path");

const file = path.resolve(process.argv[2] ?? "");
const repository = path.resolve(__dirname, "../../..");
if (path.basename(file) !== "package.json" || !path.relative(repository, file).match(/^\.\.|^[A-Za-z]:/)) {
  console.error("Give the package.json of the copy, never the one of the project.");
  process.exit(1);
}
const json = JSON.parse(fs.readFileSync(file, "utf8"));
json.expo ??= {};
json.expo.autolinking ??= {};
const android = (json.expo.autolinking.android ??= {});
const launcher = ["expo-dev-client", "expo-dev-launcher", "expo-dev-menu", "expo-dev-menu-interface"];
android.exclude = [...new Set([...(android.exclude ?? json.expo.autolinking.exclude ?? []), ...launcher])];
fs.writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
