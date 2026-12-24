// M10-T11.1: the plugin that adds the alert helper to the iPhone build, and the safety rules of its source.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { helpers } = require("../../plugins/withAlertContent.js");
const mobile = fileURLToPath(new URL("../../", import.meta.url));
const read = (file: string) => readFileSync(join(mobile, file), "utf8");
const ids = helpers.alertContentIdentifiers("com.example.app");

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
			sourceTree = "<group>";
		};
/* End PBXGroup section */
/* Begin PBXNativeTarget section */
		13B07F861A680F5B00A75B9A /* Workplace */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = 13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "Workplace" */;
			buildPhases = (
			);
			buildRules = (
			);
			dependencies = (
			);
			name = Workplace;
			productName = Workplace;
			productType = "com.apple.product-type.application";
		};
/* End PBXNativeTarget section */
/* Begin PBXProject section */
		83CBB9F71A601CBA00E9B192 /* Project object */ = {
			isa = PBXProject;
			attributes = {
				TargetAttributes = {
				};
			};
			buildConfigurationList = 13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "Workplace" */;
			mainGroup = 83CBB9F61A601CBA00E9B192;
			projectDirPath = "";
			projectRoot = "";
			targets = (
				13B07F861A680F5B00A75B9A /* Workplace */,
			);
		};
/* End PBXProject section */
/* Begin XCBuildConfiguration section */
		13B07F941A680F5B00A75B9A /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CURRENT_PROJECT_VERSION = 42;
			};
			name = Debug;
		};
/* End XCBuildConfiguration section */
/* Begin XCConfigurationList section */
		13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "Workplace" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				13B07F941A680F5B00A75B9A /* Debug */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Debug;
		};
/* End XCConfigurationList section */
	};
	rootObject = 83CBB9F71A601CBA00E9B192 /* Project object */;
}
`;

describe("withAlertContent", () => {
  it("gives the helper its own app number and the keychain group of the app", () => {
    expect(ids).toEqual({ extensionBundleId: "com.example.app.AlertContent", keychainGroup: "$(AppIdentifierPrefix)com.example.app" });
    expect(() => helpers.alertContentIdentifiers("")).toThrow(/bundleIdentifier/);
    expect(helpers.extensionEntitlements(ids)).toContain("<string>$(AppIdentifierPrefix)com.example.app</string>");
    expect(helpers.extensionInfoPlist()).toContain("com.apple.usernotifications.service");
    expect(helpers.extensionInfoPlist()).toContain("$(PRODUCT_MODULE_NAME).NotificationService");
  });

  it("asks EAS to sign it once and keeps the other helper", () => {
    const other = { targetName: "WorkspaceScreenShare", bundleIdentifier: "x.y" };
    const start = { extra: { eas: { projectId: "p", build: { experimental: { ios: { appExtensions: [other] } } } } } };
    const { eas } = helpers.applyEasExtension(helpers.applyEasExtension(start, ids), ids).extra;
    expect(eas.projectId).toBe("p");
    expect(eas.build.experimental.ios.appExtensions).toEqual([
      other,
      {
        targetName: "AlertContent",
        bundleIdentifier: "com.example.app.AlertContent",
        entitlements: { "keychain-access-groups": ["$(AppIdentifierPrefix)com.example.app"] },
      },
    ]);
  });

  it("adds the target once, beside the screen sharing helper, with the versions of the app", () => {
    const file = join(mkdtempSync(join(tmpdir(), "alert-")), "project.pbxproj");
    writeFileSync(file, PBXPROJ);
    const project = require("xcode").project(file);
    project.parseSync();
    const share = require("../../plugins/withScreenShare.js").helpers;
    share.addExtensionTarget(project, share.screenShareIdentifiers("com.example.app"), "16.4");
    helpers.addExtensionTarget(project, ids, { version: "1.4.0" });
    helpers.addExtensionTarget(project, ids, { version: "1.4.0" });
    const targets = Object.values(project.pbxNativeTargetSection()).filter((t) => typeof t === "object") as { name: string }[];
    expect(targets.map((t) => t.name.replaceAll('"', ""))).toEqual(["Workplace", "WorkspaceScreenShare", "AlertContent"]);
    const settings = (Object.values(project.pbxXCBuildConfigurationSection()) as { buildSettings?: Record<string, string> }[])
      .flatMap((c) => (c.buildSettings?.PRODUCT_BUNDLE_IDENTIFIER === '"com.example.app.AlertContent"' ? [c.buildSettings] : []));
    expect(settings.length).toBeGreaterThan(0);
    for (const s of settings)
      expect(s).toMatchObject({ CURRENT_PROJECT_VERSION: "42", MARKETING_VERSION: "1.4.0", CODE_SIGN_ENTITLEMENTS: '"AlertContent/AlertContent.entitlements"' });
    const written = project.writeSync();
    expect(written).toContain("NotificationService.swift in Sources");
    expect(written).toContain("AlertContent.appex");
  });
});

describe("the source of the helper", () => {
  const source = read("plugins/alertContent/ios/NotificationService.swift");

  it("reads the sign-in under the names the app saves it", () => {
    const client = read("src/client.ts");
    for (const key of ["schach.session", "schach.endpoint"]) {
      expect(client).toContain(`"${key}"`);
      expect(source).toContain(`saved("${key}")`);
    }
    // The name of the service that expo-secure-store uses without options.
    const store = read("node_modules/expo-secure-store/ios/SecureStoreModule.swift");
    expect(store).toContain('options.keychainService ?? "app"');
    expect(store).toContain('"auth" : "no-auth"');
    expect(source).toContain('"app:no-auth"');
  });

  it("asks only when details are on, only over https, and follows no redirect", () => {
    expect(source).toContain('alert["showDetails"] as? String == "1"');
    expect(source).toContain("preview.showDetails == true");
    expect(source).toContain('server.scheme == "https"');
    expect(source).toContain("completionHandler(nil)");
  });
});
