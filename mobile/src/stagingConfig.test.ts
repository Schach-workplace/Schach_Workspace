import { afterEach, expect, it, vi } from "vitest";
import profiles from "../eas.json";
import { configuredServer } from "./serverConfig";
import type { ConfigContext } from "expo/config";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function config(endpoint?: string) {
  vi.stubEnv("EXPO_PUBLIC_STAGING_BUILD", profiles.build.staging.env.EXPO_PUBLIC_STAGING_BUILD);
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", profiles.build.production.env.EXPO_PUBLIC_SERVER_URL);
  vi.stubEnv("EXPO_PUBLIC_STAGING_SERVER_URL", endpoint);
  vi.stubEnv("GOOGLE_SERVICES_JSON", "production-only.json");
  vi.stubEnv("STAGING_GOOGLE_SERVICES_JSON", undefined);
  const { default: resolveConfig } = await import("../app.config");
  return resolveConfig({ config: {} } as ConfigContext);
}

it.each([
  undefined, "", "http://staging.invalid", "https://user@staging.invalid", "https://staging.invalid/path",
  "https://staging.invalid?foo", "https://staging.invalid#hash",
  profiles.build.production.env.EXPO_PUBLIC_SERVER_URL, "https://WORK.schachengineers.com.:8443/",
])("rejects unsafe staging configuration %s before building or signing in", async (url) => {
  await expect(config(url)).rejects.toThrow("EXPO_PUBLIC_STAGING_SERVER_URL");
  expect(() => configuredServer()).toThrow("EXPO_PUBLIC_STAGING_SERVER_URL");
});

it("uses the dedicated staging origin and app identifiers without inheriting production delivery settings", async () => {
  const origin = "https://staging.example.invalid";
  vi.stubEnv("EXPO_PUBLIC_ACCESS_LINKS", "1");
  const result = await config(origin + "/");
  expect(configuredServer()).toBe(origin);
  expect(result.scheme).toBe("workspace-staging");
  expect(result.android?.package).toBe("com.schachengineers.workspace.staging");
  expect(result.ios?.bundleIdentifier).toBe(result.android?.package);
  expect(result.android?.googleServicesFile).toBeUndefined();
  expect(result.ios?.associatedDomains).toEqual(["applinks:staging.example.invalid"]);
  expect(result.android?.intentFilters?.[0]).toMatchObject({
    autoVerify: true, data: [{ scheme: "https", host: "staging.example.invalid", path: "/access-link" }],
  });
});
