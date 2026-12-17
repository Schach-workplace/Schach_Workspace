import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const plugin = require("../../plugins/withCallKit.js") as {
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

  it("is registered in the app config", async () => {
    const { readFileSync } = await import("node:fs");
    const config = readFileSync(new URL("../../app.config.ts", import.meta.url), "utf8");
    expect(config).toContain('"./plugins/withCallKit"');
  });
});
