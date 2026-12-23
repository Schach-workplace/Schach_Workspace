// @vitest-environment happy-dom
// U-SHELL-01: old pages read the app data through Workspace.tsx, new pages from
// the shell folder. Both must be one provider with one state.
import { useLayoutEffect, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as old from "../../Workspace";
import { WorkspaceProvider, useWorkspace } from "./WorkspaceProvider";
import { client } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";

const env = vi.hoisted(() => ({
  state: (_s: string) => {},
  recovered: 0,
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
vi.mock("../../capture", () => ({
  setCaptureContext: () => {},
  clearCaptures: () => {},
  recoverCamera: async () => {
    env.recovered++;
    return null;
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: any) => createElement("div", {}, children),
}));
vi.mock("expo-router", () => ({ router: { push: vi.fn() } }));
vi.mock("expo-notifications", () => ({
  getLastNotificationResponseAsync: async () => null,
  addNotificationReceivedListener: () => ({ remove() {} }),
  addNotificationResponseReceivedListener: () => ({ remove() {} }),
  addPushTokenListener: () => ({ remove() {} }),
  setNotificationHandler: () => {},
  getPermissionsAsync: async () => ({ granted: false }),
}));
vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: (_e: string, fn: (s: string) => void) => {
      env.state = fn;
      return { remove() {} };
    },
  },
  Platform: { OS: "android" },
  StyleSheet: { create: (s: any) => s },
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  Button: () => null,
  ScrollView: ({ children }: any) => createElement("div", {}, children),
}));

let oldPage: ReturnType<typeof old.useWorkspace>;
let newPage: ReturnType<typeof useWorkspace>;
function OldPage() {
  const current = old.useWorkspace();
  useLayoutEffect(() => {
    oldPage = current;
  });
  return null;
}
function NewPage() {
  const current = useWorkspace();
  useLayoutEffect(() => {
    newPage = current;
  });
  return null;
}

let title = "";
let events: { eventId: string; conversationId: string; read: boolean; kind: string }[] = [];
let root: Root;
const bootstraps = () =>
  vi.mocked(client.request).mock.calls.filter(([path]) => path === "/companies/c/bootstrap").length;

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  title = "First title";
  events = [];
  env.recovered = 0;
  client.token = "token";
  vi.spyOn(client, "restore").mockResolvedValue();
  vi.spyOn(client, "request").mockImplementation(async (path: string) => {
    if (path === "/auth/session")
      return { user: { id: "u", name: "User" }, companies: [{ id: "c", name: "Company" }] } as any;
    if (path === "/devices") return { id: "device" } as any;
    if (path.endsWith("/bootstrap"))
      return {
        readBasis: "basis",
        me: { id: "u", role: "member" },
        people: [],
        tasks: [],
        expenses: [],
        company: { id: "c", timezone: "Asia/Kolkata" },
      } as any;
    if (path.endsWith("/inbox")) return { events } as any;
    if (path.includes("/conversations"))
      return { conversations: [{ id: "room", title }], cursor: "", hasMore: false } as any;
    return { tasks: [{ id: "t", title }], expenses: [], cursor: "", hasMore: false } as any;
  });
  root = createRoot(document.createElement("div"));
  // The app mounts the provider through the old path until M12.
  await act(async () =>
    root.render(
      <old.WorkspaceProvider>
        <OldPage />
        <NewPage />
      </old.WorkspaceProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearAllDrafts();
  client.token = "";
  client.clearGeneration();
});

it("gives old and new pages one provider, the same data and the same updates", async () => {
  expect(old.WorkspaceProvider).toBe(WorkspaceProvider);
  expect(old.useWorkspace).toBe(useWorkspace);
  expect(newPage.work?.tasks[0]?.title).toBe("First title");
  expect(newPage).toBe(oldPage);

  await act(async () => newPage.select("room"));
  expect(oldPage.selected).toBe("room");
  await act(async () => oldPage.setError("Could not save."));
  expect(newPage.error).toBe("Could not save.");
  expect(newPage).toBe(oldPage);
});

it("reads the data again every 15 seconds for both pages", async () => {
  const before = bootstraps();
  title = "Second title";
  await act(async () => {
    await vi.advanceTimersByTimeAsync(14_999);
  });
  expect(bootstraps()).toBe(before);
  expect(newPage.work?.tasks[0]?.title).toBe("First title");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(bootstraps()).toBe(before + 1);
  expect(oldPage.work?.tasks[0]?.title).toBe("Second title");
  expect(newPage.work?.tasks[0]?.title).toBe("Second title");
  expect(newPage.conversations[0]?.title).toBe("Second title");

  title = "Third title";
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });
  expect(bootstraps()).toBe(before + 2);
  expect(newPage.work?.tasks[0]?.title).toBe("Third title");
  expect(newPage).toBe(oldPage);
});

it("reads all data again for both pages when a refresh finds a new event", async () => {
  const before = bootstraps();
  const records = oldPage.recordEpoch;
  title = "Changed by another person";
  events = [{ eventId: "e1", conversationId: "room", read: false, kind: "work_linked" }];
  // An inbox-only refresh keeps the tasks. The work event in it asks for the rest.
  await act(async () => oldPage.refresh("attention"));
  expect(bootstraps()).toBe(before + 2);
  expect(newPage.inbox.map((event) => event.eventId)).toEqual(["e1"]);
  expect(newPage.work?.tasks[0]?.title).toBe("Changed by another person");
  expect(newPage.recordEpoch).toBe(records + 1);
  expect(newPage).toBe(oldPage);

  // The same event does not count twice.
  await act(async () => newPage.refresh("attention"));
  expect(bootstraps()).toBe(before + 3);
  expect(oldPage.recordEpoch).toBe(records + 1);
});

it("keeps a running call and asks for the interrupted photo after Android returns to the app", async () => {
  const call = { token: "fixture", url: "wss://fixture.invalid", call: { id: "call", kind: "audio", version: 1 } };
  await act(async () => oldPage.setCall(call));
  expect(newPage.call).toBe(call);
  await act(async () => env.state("background"));
  expect(newPage.work).toBeNull();
  expect(newPage.call).toBe(call);
  expect(env.recovered).toBe(0);
  await act(async () => env.state("active"));
  await vi.waitFor(() => expect(env.recovered).toBe(1));
  expect(oldPage.foreground).toBe(true);
  expect(oldPage.call).toBe(call);
  expect(newPage.call).toBe(call);
});
