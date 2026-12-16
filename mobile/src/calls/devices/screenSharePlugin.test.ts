// T032.02: the screen share config plugin (Android projection checks and the
// iOS broadcast upload extension). Native builds cannot run here; these
// tests cover the decisions and the generated project changes.
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const plugin = require("../../../plugins/withScreenShare.js");
const helpers = plugin.helpers;

const PBXPROJ = `// !$*UTF8*$!
{
	archiveVersion = 1;
	classes = {
	};
	objectVersion = 54;
	objects = {
/* Begin PBXGroup section */
		83CBB9F61A601CBA00E9B192 = {
			isa = PBXGroup;
			children = (
			);
			indentWidth = 2;
			sourceTree = "<group>";
			tabWidth = 2;
		};
/* End PBXGroup section */
/* Begin PBXNativeTarget section */
		13B07F861A680F5B00A75B9A /* Workspace */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = 13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "Workspace" */;
			buildPhases = (
			);
			buildRules = (
			);
			dependencies = (
			);
			name = Workspace;
			productName = Workspace;
			productType = "com.apple.product-type.application";
		};
/* End PBXNativeTarget section */
/* Begin PBXProject section */
		83CBB9F71A601CBA00E9B192 /* Project object */ = {
			isa = PBXProject;
			attributes = {
				LastUpgradeCheck = 1130;
				TargetAttributes = {
					13B07F861A680F5B00A75B9A = {
						LastSwiftMigration = 1250;
					};
				};
			};
			buildConfigurationList = 83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "Workspace" */;
			compatibilityVersion = "Xcode 12.0";
			developmentRegion = en;
			hasScannedForEncodings = 0;
			knownRegions = (
				en,
			);
			mainGroup = 83CBB9F61A601CBA00E9B192;
			projectDirPath = "";
			projectRoot = "";
			targets = (
				13B07F861A680F5B00A75B9A /* Workspace */,
			);
		};
/* End PBXProject section */
/* Begin XCBuildConfiguration section */
		13B07F941A680F5B00A75B9A /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CURRENT_PROJECT_VERSION = 42;
				PRODUCT_NAME = Workspace;
			};
			name = Debug;
		};
		83CBBA201A601CBA00E9B192 /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				SDKROOT = iphoneos;
			};
			name = Debug;
		};
/* End XCBuildConfiguration section */
/* Begin XCConfigurationList section */
		13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "Workspace" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				13B07F941A680F5B00A75B9A /* Debug */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Debug;
		};
		83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "Workspace" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				83CBBA201A601CBA00E9B192 /* Debug */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Debug;
		};
/* End XCConfigurationList section */
	};
	rootObject = 83CBB9F71A601CBA00E9B192 /* Project object */;
}
`;

describe("withScreenShare", () => {
  const ids = helpers.screenShareIdentifiers("com.schachengineers.workspace");

  it("derives the App Group and extension bundle id from the app", () => {
    expect(ids).toEqual({
      name: "WorkspaceScreenShare",
      appGroup: "group.com.schachengineers.workspace",
      extensionBundleId: "com.schachengineers.workspace.WorkspaceScreenShare",
    });
    expect(() => helpers.screenShareIdentifiers("")).toThrow(/bundleIdentifier/);
    expect(() => helpers.screenShareIdentifiers("com.x", { extensionName: "bad name" })).toThrow();
  });

  it("names the extension and group in the app and grants the group to both", () => {
    expect(helpers.applyAppInfoPlist({ CFBundleName: "Workspace" }, ids)).toEqual({
      CFBundleName: "Workspace",
      RTCAppGroupIdentifier: "group.com.schachengineers.workspace",
      RTCScreenSharingExtension: "com.schachengineers.workspace.WorkspaceScreenShare",
    });
    const once = helpers.applyGroupEntitlement({}, ids.appGroup);
    expect(helpers.applyGroupEntitlement(once, ids.appGroup)).toEqual({
      "com.apple.security.application-groups": ["group.com.schachengineers.workspace"],
    });
    const info = helpers.extensionInfoPlist(ids, "1.2.3");
    expect(info).toContain("<string>com.apple.broadcast-services-upload</string>");
    expect(info).toContain("<string>RPBroadcastProcessModeSampleBuffer</string>");
    expect(info).toContain("<key>RTCAppGroupIdentifier</key><string>group.com.schachengineers.workspace</string>");
    expect(info).toContain("<string>1.2.3</string>");
    // The extension's build number follows the app's.
    expect(info).toContain("<key>CFBundleVersion</key><string>$(CURRENT_PROJECT_VERSION)</string>");
    expect(helpers.extensionInfoPlist(ids, "1.2.3", "57")).toContain("<key>CFBundleVersion</key><string>57</string>");
    expect(helpers.extensionEntitlements(ids)).toContain("<string>group.com.schachengineers.workspace</string>");
  });

  it("requires LiveKit's MediaProjection service and the foreground service permissions on Android", () => {
    expect(() => helpers.assertAndroidProjection({ plugins: [] })).toThrow(/enableScreenShareService/);
    expect(() =>
      helpers.assertAndroidProjection({ plugins: [["@livekit/react-native-expo-plugin", { android: { enableScreenShareService: true } }]] }),
    ).not.toThrow();
    const manifest = { manifest: { "uses-permission": [{ $: { "android:name": "android.permission.FOREGROUND_SERVICE" } }] } };
    helpers.applyAndroidPermissions(manifest);
    helpers.applyAndroidPermissions(manifest);
    expect(manifest.manifest["uses-permission"].map((p: any) => p.$["android:name"])).toEqual([
      "android.permission.FOREGROUND_SERVICE",
      "android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION",
    ]);
  });

  it("asks EAS to provision the extension once", () => {
    const config = helpers.applyEasExtension(helpers.applyEasExtension({ extra: { eas: { projectId: "p" } } }, ids), ids);
    expect(config.extra.eas.projectId).toBe("p");
    expect(config.extra.eas.build.experimental.ios.appExtensions).toEqual([
      {
        targetName: "WorkspaceScreenShare",
        bundleIdentifier: "com.schachengineers.workspace.WorkspaceScreenShare",
        entitlements: { "com.apple.security.application-groups": ["group.com.schachengineers.workspace"] },
      },
    ]);
  });

  it("adds the broadcast extension target to the Xcode project once, embedded in the app", () => {
    const xcode = require("xcode");
    const dir = mkdtempSync(join(tmpdir(), "t032-"));
    const file = join(dir, "project.pbxproj");
    writeFileSync(file, PBXPROJ);
    const project = xcode.project(file);
    project.parseSync();
    helpers.addExtensionTarget(project, ids, "16.4");
    helpers.addExtensionTarget(project, ids, "16.4");
    const targets = Object.values(project.pbxNativeTargetSection()).filter((t: any) => typeof t === "object");
    expect(targets.map((t: any) => t.name)).toEqual(["Workspace", '"WorkspaceScreenShare"']);
    const extension = targets[1] as any;
    expect(extension.productType).toBe('"com.apple.product-type.app-extension"');
    const settings = Object.values(project.pbxXCBuildConfigurationSection())
      .filter((c: any) => typeof c === "object" && c.buildSettings?.PRODUCT_BUNDLE_IDENTIFIER)
      .map((c: any) => c.buildSettings);
    expect(settings.length).toBeGreaterThan(0);
    for (const s of settings) {
      expect(s.PRODUCT_BUNDLE_IDENTIFIER).toBe('"com.schachengineers.workspace.WorkspaceScreenShare"');
      expect(s.CODE_SIGN_ENTITLEMENTS).toBe('"WorkspaceScreenShare/WorkspaceScreenShare.entitlements"');
      expect(s.INFOPLIST_FILE).toBe('"WorkspaceScreenShare/Info.plist"');
      expect(s.APPLICATION_EXTENSION_API_ONLY).toBe("YES");
      // Without ios.buildNumber: the app target's build number and default marketing version.
      expect(s.CURRENT_PROJECT_VERSION).toBe("42");
      expect(s.MARKETING_VERSION).toBe("1.0");
    }
    // With the app config's versions.
    const other = xcode.project(file);
    other.parseSync();
    helpers.addExtensionTarget(other, ids, "16.4", { version: "1.4.0", buildNumber: "77" });
    const versions = Object.values(other.pbxXCBuildConfigurationSection())
      .filter((c: any) => typeof c === "object" && c.buildSettings?.PRODUCT_BUNDLE_IDENTIFIER)
      .map((c: any) => [c.buildSettings.MARKETING_VERSION, c.buildSettings.CURRENT_PROJECT_VERSION]);
    expect(versions.length).toBeGreaterThan(0);
    for (const v of versions) expect(v).toEqual(["1.4.0", "77"]);
    const serialized = project.writeSync();
    expect(serialized).toContain("SampleHandler.swift in Sources");
    expect(serialized).toContain("ReplayKit.framework");
    expect(serialized).toContain("WorkspaceScreenShare.appex");
  });

  it("is registered after LiveKit's plugin in the app config", async () => {
    const source = require("node:fs").readFileSync(join(__dirname, "../../../app.config.ts"), "utf8");
    const livekit = source.indexOf('"@livekit/react-native-expo-plugin"');
    const share = source.indexOf('"./plugins/withScreenShare"');
    expect(livekit).toBeGreaterThan(-1);
    expect(share).toBeGreaterThan(livekit);
  });
});
