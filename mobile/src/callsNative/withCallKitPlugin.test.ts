import { mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const mobile = fileURLToPath(new URL("../../", import.meta.url));
const controller = readFileSync(join(mobile, "modules/schach-callkit/ios/SchachCallKitController.swift"), "utf8");
const moduleSource = readFileSync(join(mobile, "modules/schach-callkit/ios/SchachCallKitModule.swift"), "utf8");
const plugin = require("../../plugins/withCallKit.js") as {
  CALL_ICON: string;
  writeCallIcon(projectRoot: string, appFolder: string): Promise<void>;
  addVoipBackgroundMode(info: Record<string, unknown>): Record<string, unknown>;
  addPushEntitlement(entitlements: Record<string, unknown>): Record<string, unknown>;
};

describe("withCallKit config plugin (T031)", () => {
  it("adds the voip background mode once and keeps existing modes", () => {
    expect(plugin.addVoipBackgroundMode({})).toEqual({ UIBackgroundModes: ["audio", "voip"] });
    const info = { UIBackgroundModes: ["remote-notification", "audio"], CFBundleName: "Workspace" };
    const next = plugin.addVoipBackgroundMode(info);
    expect(next).toEqual({ UIBackgroundModes: ["remote-notification", "audio", "voip"], CFBundleName: "Workspace" });
    expect(plugin.addVoipBackgroundMode(next)).toEqual(next);
    expect(info.UIBackgroundModes).toEqual(["remote-notification", "audio"]);
  });

  it("adds the push entitlement only when none is set (no keys, no team ids)", () => {
    expect(plugin.addPushEntitlement({})).toEqual({ "aps-environment": "development" });
    expect(plugin.addPushEntitlement({ "aps-environment": "production" })).toEqual({ "aps-environment": "production" });
  });

  it("puts the helmet into the app under the name the call screen loads (M10-T10)", async () => {
    const app = mkdtempSync(join(tmpdir(), "callkit-"));
    await plugin.writeCallIcon(mobile, app);
    const folder = join(app, "Images.xcassets", `${plugin.CALL_ICON}.imageset`);
    const { images } = JSON.parse(readFileSync(join(folder, "Contents.json"), "utf8")) as { images: { filename: string }[] };
    expect(readFileSync(join(folder, images[0].filename)).equals(readFileSync(join(mobile, "assets/opening/splash-mark.png")))).toBe(true);
    expect(controller).toContain(`UIImage(named: "${plugin.CALL_ICON}")`);
  });

  it("shows every ring message to the iPhone, and says Workplace (M10-T10)", () => {
    const from = (start: string, end: string) => {
      const at = controller.indexOf(start);
      expect(at).toBeGreaterThan(-1);
      return controller.slice(at, controller.indexOf(end, at));
    };
    // Each way out of the push handler reports a call first: malformed, already shown, late, new.
    const ring = from("func reportRing(", "/// A cancel push");
    expect(ring.match(/reportNewIncomingCall|reportAndEnd\(/g)).toHaveLength(4);
    expect(from("func reportCancel(", "static func cancelReason").match(/reportNewIncomingCall|reportAndEnd\(/g)).toHaveLength(3);
    expect(from("private func reportAndEnd(", "private func track")).toContain("reportNewIncomingCall");
    expect(controller).not.toMatch(/"Workspace/);
  });

  it("is registered in the app config", () => {
    const config = readFileSync(new URL("../../app.config.ts", import.meta.url), "utf8");
    expect(config).toContain('"./plugins/withCallKit"');
  });

  it("attaches the live emitter only when JavaScript drains the cold launch events", () => {
    expect(moduleSource).not.toContain("OnStartObserving");
    expect(moduleSource).toMatch(/Function\("takePendingEvents"\)[\s\S]+?\.takePendingEvents \{/);
    expect(controller).toMatch(/func takePendingEvents\([\s\S]+?onMainSync \{\s*out = self\.pending\s+self\.pending\.removeAll\(\)\s+self\.emitter = emit/);
  });
});
