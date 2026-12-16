// @vitest-environment happy-dom
// T018.02: sign-out, a company switch and a hard denial tear down the scoped
// stores; sign-out and a switch also close the shared realtime sockets.
import { useLayoutEffect, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceProvider, useWorkspace } from "./Workspace";
import { client } from "./client";
import { clearAllDrafts, readDraft, writeDraft } from "./conversationDrafts";
import {
  recallExportRetryKey,
  rememberExportRetryKey,
} from "../../shared/communication/exportSelection";

const env = vi.hoisted(() => ({ resets: 0, captures: 0 }));
vi.mock("./realtime", () => ({
  acquireRealtime: () => null,
  resetRealtime: () => {
    env.resets++;
  },
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
vi.mock("./capture", () => ({
  setCaptureContext: () => {},
  clearCaptures: () => {
    env.captures++;
  },
  recoverCamera: async () => null,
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
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "android" },
  StyleSheet: { create: (s: any) => s },
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  Button: () => null,
  ScrollView: ({ children }: any) => createElement("div", {}, children),
}));

let w: ReturnType<typeof useWorkspace>;
function Probe() {
  const current = useWorkspace();
  useLayoutEffect(() => {
    w = current;
  });
  return null;
}
afterEach(() => {
  vi.restoreAllMocks();
  clearAllDrafts();
  client.token = "";
  client.clearGeneration();
});

it("closes sockets and erases company A on a switch, a denial and sign-out", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  client.token = "token";
  vi.spyOn(client, "restore").mockResolvedValue();
  vi.spyOn(client, "logout").mockResolvedValue({ confirmed: true } as any);
  vi.spyOn(client, "request").mockImplementation(async (path) => {
    if (path === "/auth/session")
      return {
        user: { id: "u", name: "User" },
        companies: [
          { id: "a", name: "Company A" },
          { id: "b", name: "Company B" },
        ],
      } as any;
    if (path === "/devices") return { id: "device" } as any;
    const company = path.split("/")[2];
    if (path.endsWith("/bootstrap"))
      return {
        readBasis: "basis",
        me: { id: "u", role: "member" },
        people: [],
        tasks: [],
        expenses: [],
        company: { id: company, timezone: "UTC" },
      } as any;
    if (path.endsWith("/inbox")) return { events: [] } as any;
    if (path.includes("/conversations"))
      return {
        conversations: [{ id: company + "-room", title: "Room of " + company }],
        cursor: "",
        hasMore: false,
      } as any;
    return { tasks: [], expenses: [], cursor: "", hasMore: false } as any;
  });
  const scope = (company: string) => ({
    serverOrigin: client.endpoint,
    companyId: company,
    userId: "u",
    conversationId: company + "-room",
    threadRootId: "",
  });
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () =>
      root.render(
        <WorkspaceProvider>
          <Probe />
        </WorkspaceProvider>,
      ),
    );
    expect(w.work?.company.id).toBe("a");
    writeDraft(scope("a"), { body: "Quarterly zirconledger" });
    rememberExportRetryKey("a:a-room", { key: "export-a", fingerprint: "f" });

    const beforeSwitch = { ...env };
    await act(async () => w.switchCompany("b"));
    expect(env.resets).toBeGreaterThan(beforeSwitch.resets);
    expect(env.captures).toBeGreaterThan(beforeSwitch.captures);
    expect(readDraft(scope("a")).body).toBe("");
    expect(recallExportRetryKey("a:a-room")).toBeNull();
    expect(w.work?.company.id).toBe("b");
    expect(JSON.stringify(w.conversations)).not.toContain("Room of a");

    // A hard denial erases private data but leaves sockets to mounted views.
    writeDraft(scope("b"), { body: "Company B text" });
    const beforeDenial = { ...env };
    await act(async () => {
      client.onPolicyChange?.(404);
    });
    expect(readDraft(scope("b")).body).toBe("");
    expect(env.captures).toBeGreaterThan(beforeDenial.captures);
    expect(env.resets).toBe(beforeDenial.resets);

    writeDraft(scope("b"), { body: "Company B text" });
    const beforeSignOut = { ...env };
    await act(async () => w.signOut());
    expect(env.resets).toBeGreaterThan(beforeSignOut.resets);
    expect(readDraft(scope("b")).body).toBe("");
    expect(w.session).toBeNull();
    expect(w.conversations).toEqual([]);
  } finally {
    await act(async () => root.unmount());
  }
});

it("clears export retry keys and drafts but keeps sockets when the access basis changes", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  client.token = "token";
  let basis = "graph-1";
  vi.spyOn(client, "restore").mockResolvedValue();
  vi.spyOn(client, "request").mockImplementation(async (path) => {
    if (path === "/auth/session")
      return { user: { id: "u", name: "User" }, companies: [{ id: "a", name: "Company A" }] } as any;
    if (path === "/devices") return { id: "device" } as any;
    if (path.endsWith("/bootstrap"))
      return {
        readBasis: basis,
        me: { id: "u", role: "member" },
        people: [],
        tasks: [],
        expenses: [],
        company: { id: "a", timezone: "UTC" },
      } as any;
    if (path.endsWith("/inbox")) return { events: [] } as any;
    return { tasks: [], expenses: [], conversations: [], cursor: "", hasMore: false } as any;
  });
  const scope = {
    serverOrigin: client.endpoint,
    companyId: "a",
    userId: "u",
    conversationId: "a-room",
    threadRootId: "",
  };
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () =>
      root.render(
        <WorkspaceProvider>
          <Probe />
        </WorkspaceProvider>,
      ),
    );
    expect(w.work?.company.id).toBe("a");
    writeDraft(scope, { body: "Written under the old graph" });
    rememberExportRetryKey("a:a-room", { key: "export-a", fingerprint: "f" });
    const before = { ...env };
    basis = "graph-2";
    await act(async () => w.refresh());
    expect(recallExportRetryKey("a:a-room")).toBeNull();
    expect(readDraft(scope).body).toBe("");
    expect(env.captures).toBeGreaterThan(before.captures);
    expect(env.resets).toBe(before.resets);
  } finally {
    await act(async () => root.unmount());
  }
});
