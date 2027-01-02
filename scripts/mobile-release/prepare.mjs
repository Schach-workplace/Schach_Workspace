// Only on the build computer of GitHub: leaves the Expo launcher and its menu out of the Android app, like
// scripts/mobile-e2e/lib/no-launcher.cjs does for the copy on a computer. It changes mobile/package.json of this checkout.
import { readFileSync, writeFileSync } from "node:fs";

if (process.env.GITHUB_ACTIONS !== "true") throw new Error("Only for GitHub Actions: it changes package.json.");
const file = new URL("../../mobile/package.json", import.meta.url);
const json = JSON.parse(readFileSync(file, "utf8"));
json.expo ??= {};
json.expo.autolinking ??= {};
const android = (json.expo.autolinking.android ??= {});
const launcher = ["expo-dev-client", "expo-dev-launcher", "expo-dev-menu", "expo-dev-menu-interface"];
android.exclude = [...new Set([...(android.exclude ?? json.expo.autolinking.exclude ?? []), ...launcher])];
writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
