// @vitest-environment happy-dom
// C-CHAT-17: the chat page: filters, and one search for chats, messages and people.
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearRoomInvitationCache } from "../../../../../shared/communication/membership";
import { clearRecentSearches } from "../../../../../shared/communication/search";
import { EMPTY_NAV } from "../../../../../shared/communication/spaces";
import { SEARCH_WAIT_MS } from "../../search/useSearch";
import { ChatListScreen } from "./ChatListScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  strip: null as object | null,
  say: () => {}, // one function, as in the app: the reading of the unread numbers hangs on it
  reload: async () => {},
  select: vi.fn(),
  loadMore: vi.fn(),
  router: { push: vi.fn() },
  client: { endpoint: "https://one.test", generation: 1, requestSearch: vi.fn(), request: vi.fn() },
}));
vi.mock("../../../client", () => ({ client: env.client }));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../../navStore", () => ({
  useConnectNav: () => ({ nav: EMPTY_NAV, reload: env.reload, toggleSection: async () => {} }),
}));
vi.mock("../../../messageFormat", () => ({ useConnectCapabilities: () => null }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/useWaitingItems", () => ({ useWaitingNotices: () => ({ notices: [], dismiss: () => {} }) }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: (strip: object | null) => !!strip,
  PageFrame: ({ children, floating }: { children: ReactNode; floating?: ReactNode }) => (
    <main>
      {children}
      {floating}
    </main>
  ),
}));
// The page of saved messages takes only the short words from it; the rest reads files of the phone
vi.mock("../MessageRow", () => ({ shortWords: ({ body }: { body: string }) => body }));
vi.mock("../../../ui/copyText", () => ({ copyText: async () => true }));
vi.mock("../../../IntelligenceLauncher", () => ({ IntelligenceSheet: () => null }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
vi.mock("expo-router", () => ({
  router: env.router,
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const chat = (id: string, title: string, kind: string, more = {}) => ({ id, title, kind, public: false, archived: false, ...more });
const chats = [
  chat("d1", "", "dm", { peerId: "u2", peerName: "Meera Iyer" }),
  chat("g1", "Podium drawings", "group"),
  chat("n1", "Company news", "channel"),
];
const workspace = (role = "member", more: Record<string, unknown> = {}) => ({
  company: "c", foreground: true, saved: null, policyEpoch: 1, dataAt: 1, error: "", listMore: false,
  conversations: chats, select: env.select, loadMoreConversations: env.loadMore, refresh: async () => {},
  setError: () => {}, session: { user: { id: "me" } },
  work: {
    company: { id: "c", timezone: "Asia/Kolkata" }, me: { role },
    people: [{ id: "me", name: "Asha Verma", title: "Engineer" }, { id: "u2", name: "Meera Iyer", title: "Buyer" }],
  },
  ...more,
});

/** What the server finds, by kind. An Error is a failed request. */
let answers: Record<string, object>;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.clearAllMocks();
  clearRecentSearches();
  clearRoomInvitationCache();
  Object.assign(env, { w: workspace(), strip: null });
  answers = { people: { people: [] }, rooms: { rooms: [] }, messages: { results: [], rooms: [] } };
  env.client.requestSearch.mockImplementation(async (path: string) => {
    const answer = answers[new URL(path, "https://one.test").pathname.split("/").at(-1)!];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  env.client.request.mockImplementation(async (path: string) =>
    path.includes("/attention")
      ? { conversations: [{ conversationId: "d1", unread: 0 }, { conversationId: "g1", unread: 2 }] }
      : { invitations: [] },
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (room?: string) => act(async () => root.render(<ChatListScreen room={room} onOpenSpaces={() => {}} />));
const words = () => host.textContent ?? "";
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (element: HTMLElement | null | undefined) =>
  act(async () => {
    if (!element) throw new Error(`Nothing to press in ${host.innerHTML}`);
    element.click();
  });
const field = () => find("Find a chat or message") as HTMLInputElement;
const type = async (value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_WAIT_MS); });
};
const message = { id: "m1", conversationId: "g1", senderId: "u2", body: "The podium is ready", hasFile: false };

describe("the list", () => {
  it("shows new messages first, and each filter only its chats", async () => {
    await show();
    const names = () => all("chat-row").map((row) => row.getAttribute("aria-label")?.split(",")[0]);
    expect(names()).toEqual(["Podium drawings", "Meera Iyer", "Company news"]);
    expect(words()).toContain("2 new");
    await press(find("People"));
    expect(names()).toEqual(["Meera Iyer"]);
    await press(find("Groups"));
    expect(names()).toEqual(["Podium drawings", "Company news"]);
    await press(all("chat-row")[1]);
    expect(env.select).toHaveBeenCalledWith("n1");
    expect(env.router.push).toHaveBeenCalledWith({ pathname: "/chat/[id]", params: { id: "n1", company: "c" } });
  });

  it("offers New chat, but not to a viewer", async () => {
    env.w = workspace("member", { conversations: [] });
    await show();
    expect(words()).toContain("No chats yet");
    expect(find("New chat")).not.toBeNull();
    env.w = workspace("viewer", { conversations: [] });
    await show();
    expect(words()).toContain("No chats yet");
    expect(find("New chat")).toBeNull();
  });

  it("shows the saved chats while there is no answer of the server", async () => {
    env.strip = { state: "off" };
    env.w = workspace("member", {
      foreground: false, work: null, dataAt: null, conversations: [],
      saved: { home: { data: { people: [] } }, chats: { data: { rows: chats } } },
    });
    await show();
    expect(all("chat-row")).toHaveLength(3);
    expect(all("chat-new")).toHaveLength(0);
  });
});

describe("search", () => {
  it("finds chats, messages and people in one list, and opens the message", async () => {
    answers.people = { people: [{ id: "u3", name: "Podi Rao", title: "Welder" }] };
    answers.rooms = {
      rooms: [chat("g1", "Podium drawings", "group"), chat("n2", "Podium news", "channel", { public: true })],
    };
    answers.messages = { results: [message], rooms: [chat("g1", "Podium drawings", "group")] };
    await show();
    await type("podium");
    const places = ["Chats", "Messages", "People"].map((title) => words().lastIndexOf(title));
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    expect(places[0]).toBeGreaterThanOrEqual(0);
    expect(all("found-chat")).toHaveLength(2); // the chat that is on the phone too stands there once
    expect(all("found-person")[0].textContent).toContain("Welder");
    expect(all("found-message")[0].textContent).toContain("Meera Iyer: The podium is ready");
    expect(all("chat-row")).toHaveLength(0);
    await press(all("found-message")[0]);
    expect(env.router.push).toHaveBeenCalledWith({
      pathname: "/chat/[id]", params: { id: "g1", company: "c", messageId: "m1" },
    });
    // The words come back as a last search
    await type("");
    await act(async () => { field().dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    await press(find("Search again: podium"));
    expect(field().value).toBe("podium");
  });

  it("finds a chat with one person by the name", async () => {
    await show();
    await type("meera");
    expect(all("found-chat")[0].textContent).toContain("Meera Iyer");
  });

  it("offers Clear filters when nothing was found", async () => {
    await show("g1");
    await type("zzz");
    expect(env.client.requestSearch).toHaveBeenCalledOnce();
    expect(env.client.requestSearch.mock.calls[0][0]).toContain("room=g1");
    expect(words()).toContain("Nothing found");
    await press(find("Clear filters"));
    expect(field().value).toBe("");
    expect(all("chat-row")).toHaveLength(3);
  });

  it("asks for a word in a chosen chat, and for fewer words", async () => {
    await show("g1");
    expect(words()).toContain("Type a word to search in this chat.");
    await type("a b c d e f g h i");
    expect(words()).toContain("Use up to 8 words.");
    expect(env.client.requestSearch).not.toHaveBeenCalled();
  });

  it("says which part failed, and does not say that nothing was found", async () => {
    answers.messages = Object.assign(new Error("Server error"), { status: 500 });
    await show();
    await type("zzz");
    expect(words()).toContain("Could not search messages.");
    expect(words()).not.toContain("Nothing found");
  });

  it("searches the names on the phone without internet", async () => {
    env.strip = { state: "off" };
    await show();
    await type("podium");
    expect(all("found-chat")).toHaveLength(1);
    expect(words()).toContain("People and messages need internet.");
    expect(env.client.requestSearch).not.toHaveBeenCalled();
  });
});
