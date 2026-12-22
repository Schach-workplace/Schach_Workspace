import type { ConfigContext } from "expo/config";
import { afterEach, expect, it, vi } from "vitest";
import profiles from "../eas.json";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function production(platform: "ios" | "android", server: string, staging = false) {
  vi.stubEnv("EAS_BUILD_PROFILE", "production");
  vi.stubEnv("EAS_BUILD_PLATFORM", platform);
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", server);
  vi.stubEnv("EXPO_PUBLIC_STAGING_BUILD", staging ? "1" : undefined);
  vi.stubEnv("EXPO_PUBLIC_STAGING_SERVER_URL", "https://mobile.example.invalid");
  const { default: config } = await import("../app.config");
  return config({ config: {} } as ConfigContext);
}

const server = profiles.build.production.env.EXPO_PUBLIC_SERVER_URL;

it.each(["", "http://work.schachengineers.com", "https://other.example.invalid"])(
  "rejects a missing or unexpected store endpoint %s", async endpoint => {
    await expect(production("ios", endpoint)).rejects.toThrow("Production requires");
  },
);

it("cannot build a staging client with the production profile", async () => {
  await expect(production("ios", server, true)).rejects.toThrow("Production requires");
});

it("requires the Firebase file on the Android worker", async () => {
  vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);
  await expect(production("android", server)).rejects.toThrow("GOOGLE_SERVICES_JSON");
});

it("leaves Android overlay permission out of the store build", async () => {
  vi.stubEnv("GOOGLE_SERVICES_JSON", "fixture.json");
  const app = await production("android", server);
  expect(app.android?.googleServicesFile).toBe("fixture.json");
  expect(app.android?.blockedPermissions).toContain("android.permission.SYSTEM_ALERT_WINDOW");
});

it("requires secure transport on iOS without requiring an Android file", async () => {
  vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);
  const app = await production("ios", server);
  expect(app.ios?.infoPlist?.NSAppTransportSecurity).toEqual({ NSAllowsArbitraryLoads: false });
  expect(app.ios?.bundleIdentifier).toBe(app.android?.package);
});
