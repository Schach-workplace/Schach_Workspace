// @vitest-environment happy-dom
import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import MeetingRoute from "./app/meeting/[id]";

const fixture = vi.hoisted(() => ({
  workspace: {
    company: "qa-company", session: { user: { id: "demo" } },
    policyEpoch: 1, foreground: true, restoring: false,
  },
  params: { company: "qa-company", id: "meeting", occurrence: "occurrence" },
  canGoBack: vi.fn(() => true), back: vi.fn(), replace: vi.fn(),
}));

vi.mock("expo-router", () => ({
  Redirect: ({ href }: { href: string }) => <div data-redirect={href} />,
  useLocalSearchParams: () => fixture.params,
  useFocusEffect: (callback: () => void | (() => void)) => useEffect(callback, [callback]),
  router: { canGoBack: fixture.canGoBack, back: fixture.back, replace: fixture.replace },
}));
vi.mock("./Workspace", () => ({
  useWorkspace: () => fixture.workspace,
  Page: ({ children, safeBottom, showCompanyHeader }: {
    children: ReactNode; safeBottom: boolean; showCompanyHeader: boolean;
  }) => <main data-safe-bottom={safeBottom} data-company-header={showCompanyHeader}>{children}</main>,
}));
vi.mock("./MeetingsSection", () => ({
  MeetingOccurrenceScreen: ({ meetingId }: { meetingId: string }) => <div data-meeting={meetingId} />,
}));
vi.mock("./ConnectUI", () => ({
  Action: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
vi.mock("./GluestackUI", () => ({ Text: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
vi.mock("./copy", () => ({ copy: {} }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: ReturnType<typeof createRoot> | undefined;
afterEach(() => {
  act(() => root?.unmount());
  fixture.params.company = "qa-company";
  fixture.workspace.foreground = true;
  vi.clearAllMocks();
});

async function render() {
  const host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root!.render(<MeetingRoute />));
  return host;
}

it("uses the shared themed safe-area page and offers visible Back navigation", async () => {
  const host = await render();
  expect(host.querySelector('main[data-safe-bottom="true"][data-company-header="false"]')).not.toBeNull();
  expect(host.querySelector('[data-meeting="meeting"]')).not.toBeNull();
  await act(async () => host.querySelector("button")!.click());
  expect(fixture.back).toHaveBeenCalledOnce();
});

it("rejects a meeting link for another company before showing its content", async () => {
  fixture.params.company = "other";
  const host = await render();
  expect(host.querySelector('[data-redirect="/(tabs)/work"]')).not.toBeNull();
  expect(host.querySelector("[data-meeting]")).toBeNull();
});
