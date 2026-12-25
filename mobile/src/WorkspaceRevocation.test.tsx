// @vitest-environment happy-dom
// T018.02: sign-out, a company switch and a hard denial tear down the scoped
// stores; sign-out and a switch also close the shared realtime sockets.
import { useLayoutEffect, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceProvider, useWorkspace } from "./features/shell/WorkspaceProvider";
import { client } from "./client";
import { clearAllDrafts, readDraft, writeDraft } from "./conversationDrafts";
import { offlineStore } from "../../shared/communication/offline";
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
  vi.unstubAllGlobals();
  offlineStore.reset("logout");
  clearAllDrafts();
  client.token = "";
  client.endpoint = "";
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

// M2-T05 (D-SHELL-02): the owner decided that one refused page keeps the rest.
it("keeps drafts and waiting messages when one page is refused, and clears them when the company is gone", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  client.token = "token";
  client.endpoint = "https://fixture.test";
  let member = true;
  vi.spyOn(client, "restore").mockResolvedValue();
  // The real client: only the network is made up.
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = url.slice("https://fixture.test/api".length);
    const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (path === "/auth/session")
      return answer({ user: { id: "u", name: "User" }, companies: member ? [{ id: "a", name: "Company A" }] : [] });
    if (path === "/devices") return answer({ id: "device" });
    if (path === "/companies/a/bootstrap")
      return member
        ? answer({
            readBasis: "basis",
            me: { id: "u", role: "member" },
            people: [],
            tasks: [],
            expenses: [],
            company: { id: "a", timezone: "UTC" },
          })
        : answer({}, 404);
    if (path === "/companies/a/tasks/not-mine") return answer({}, 404);
    // The message has to stay in the queue for this test.
    if (path === "/companies/a/conversations/a-room") return answer({}, 503);
    if (path.endsWith("/capabilities")) return answer({ messageFormats: [], offlineStorage: "memory" });
    return answer({ tasks: [], expenses: [], events: [], conversations: [], cursor: "", hasMore: false });
  }));
  const scope = (conversationId: string) => ({ serverOrigin: client.endpoint, companyId: "a", userId: "u", conversationId });
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<WorkspaceProvider><Probe /></WorkspaceProvider>));
    expect(w.work?.company.id).toBe("a");
    await act(async () => {
      await offlineStore.attach(scope("a-room"));
      await offlineStore.enqueue(scope("a-room"), { clientMessageId: "m1", body: "Written on site", replyToId: "" });
    });
    writeDraft(scope("b-room"), { body: "Half a sentence" });
    const before = { ...env };

    await act(async () => {
      await expect(client.request("/companies/a/tasks/not-mine")).rejects.toMatchObject({ status: 404 });
    });
    expect(readDraft(scope("b-room")).body).toBe("Half a sentence");
    expect(offlineStore.items().map((item) => item.id)).toEqual(["m1"]);
    expect(w.work?.company.id).toBe("a");
    expect(w.foreground).toBe(true);
    expect(env).toEqual(before);

    member = false;
    await act(async () => w.refresh());
    expect(readDraft(scope("b-room")).body).toBe("");
    expect(offlineStore.items()).toEqual([]);
    expect(w.work).toBeNull();
    expect(w.foreground).toBe(false);
    expect(env.captures).toBeGreaterThan(before.captures);
  } finally {
    await act(async () => root.unmount());
  }
});
