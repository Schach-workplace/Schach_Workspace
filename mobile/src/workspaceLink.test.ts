import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeAccessLink, routeAccessLink } from "./accessLink";
import { workspaceLinkToken } from "../../shared/auth/workspaceLink";

const server = "https://workspace.example";
const token = "ab".repeat(32);
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it.each(["invitation", "reset-password"])("keeps a verified %s credential out of navigation and consumes it once", (route) => {
  vi.useFakeTimers();
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", server);
  vi.stubEnv("EXPO_PUBLIC_ACCESS_LINKS", "1");
  const path = `${server}/access-link#/${route}?token=${token}`;
  expect(routeAccessLink(path.replace("workspace.example", "foreign.example"))).toBe("/login");
  expect(routeAccessLink(path.replace("https:", "workspace:"))).toBe("/login");
  expect(routeAccessLink("/task/123")).toBe("/task/123");
  const target = routeAccessLink(path);
  expect(target).toMatch(/^\/login\?accessLink=\d+$/);
  const request = target.split("=")[1];
  expect(consumeAccessLink(request, server)).toEqual({ request, route, link: path.replace("access-link", "") });
  expect(consumeAccessLink(request, server)).toBeUndefined();
  const second = routeAccessLink(path).split("=")[1];
  vi.advanceTimersByTime(60_001);
  expect(consumeAccessLink(second, server)).toBeUndefined();
});

describe("signed-out Workspace email links", () => {
  it("accepts complete invitations and resets for the selected server", () => {
    expect(workspaceLinkToken(`${server}/#/invitation?token=${token}`, server, "invitation")).toBe(token);
    expect(workspaceLinkToken(`${server}/#/reset-password?token=${token}`, server, "reset-password")).toBe(token);
  });
  it.each([
    `https://other.example/#/invitation?token=${token}`,
    `https://someone@workspace.example/#/invitation?token=${token}`,
    `${server}/#/reset-password?token=${token}`,
    `${server}/join#/invitation?token=${token}`,
    `${server}/#/invitation?token=${token}&next=other`,
    `${server}/#/invitation?token=partial`,
  ])("rejects links outside the invitation contract", (link) => {
    expect(workspaceLinkToken(link, server, "invitation")).toBe("");
  });
});
