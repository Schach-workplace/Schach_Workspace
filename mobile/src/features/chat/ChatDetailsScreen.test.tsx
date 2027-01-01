// @vitest-environment happy-dom
// C-CHAT-20: owner, moderator, member and viewer each see the right buttons; all rows of the old details sheet have a
// place.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "../shell/workspaceTypes";
import { ChatDetailsScreen, seenWords, type ChatDetailsScreenProps } from "./ChatDetailsScreen";

const env = vi.hoisted(() => ({
  say: vi.fn(),
  request: vi.fn(),
  push: vi.fn(),
  openPage: vi.fn(() => true),
  openTool: vi.fn(),
  favourite: vi.fn(async () => {}),
  meta: {} as object,
  there: {} as Record<string, object>,
  tool: (words: string) => ({ default: () => words }),
  w: {
    company: "c",
    foreground: true,
    call: null,
    session: { user: { id: "me" } },
    refresh: async () => {},
    setError: () => {},
    conversations: [],
    work: {
      me: { role: "member" },
      people: [
        { id: "me", name: "Rohan Mehta", active: true, role: "member", title: "Founder" },
        { id: "neha", name: "Neha Rao", active: true, role: "member", title: "Site engineer" },
        { id: "dev", name: "Dev Kulkarni", active: true, role: "member", title: "", departmentId: "f" },
        { id: "asha", name: "Asha", active: true, role: "member", title: "" },
      ],
      departments: [{ id: "f", name: "Finance" }],
    },
  },
}));
vi.mock("../../client", () => ({ client: { request: env.request }, NativeApiError: class extends Error {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../notifications", () => ({ loadRoomLevel: async () => ({ level: "all", explicit: true }), saveRoomLevel: vi.fn() }));
// The tools of today
vi.mock("../calls/recordings/RecordingsList", () => ({ RecordingsList: () => "Recordings of today." }));
vi.mock("../calls/recordings/TranscriptsList", () => ({ TranscriptsList: () => "Transcripts of today." }));
vi.mock("./details/ChatSessions", () => ({
  ChatSessions: ({ onWebinar }: { onWebinar: () => void }) =>
    createElement("button", { "data-testid": "details-webinar", onClick: onWebinar }, "Sessions of today."),
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("./details/usePeerPresence", () => ({
  usePresenceOf: (_company: string, people: string[]) => (id: string) => (people.includes(id) ? env.there[id] : undefined),
}));
vi.mock("./work/chatPages", () => ({ openChatPage: env.openPage, useCanOpenChatPages: () => true }));
vi.mock("./slots/chatPages", () => ({ openChatPage: env.openTool, useChatPages: () => ({ canPin: false }) }));
vi.mock("../../navStore", () => ({
  useConnectNav: () => ({ nav: { spaces: [], categories: [], favorites: [] }, toggleFavorite: env.favourite }),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

let root: Root;
let host: HTMLElement;
const go = {
  onChanged: vi.fn(async () => {}), onBack: vi.fn(), onLeft: vi.fn(), onCall: vi.fn(), onSearch: vi.fn(),
  onMessage: vi.fn(), onChat: vi.fn(), onLastSeen: vi.fn(),
};

const group = {
  id: "r", title: "Phoenix site team", kind: "group", public: false, archived: false, version: 1, forwarding: "selected",
} as Conversation;
const direct = { ...group, id: "d", kind: "dm", title: "", peerId: "dev", peerName: "Dev Kulkarni" } as Conversation;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.there = {};
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (path.endsWith("/retention")) return {};
    return method ? { ok: true } : env.meta;
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

function show(mine: string, conversation = group, props: Partial<ChatDetailsScreenProps> = {}, more: object[] = []) {
  env.meta = {
    conversation,
    members: [
      { userId: "me", role: mine, epoch: 1 },
      { userId: "neha", role: mine === "owner" ? "moderator" : "owner", epoch: 1 },
      { userId: "dev", role: "viewer", epoch: 1 },
      ...more,
    ],
    // The answer of the server counts, not what the list of chats said before
    permissions: { ...conversation.permissions, manage: ["owner", "moderator"].includes(mine), leave: conversation.kind !== "dm", joined: true },
  };
  const name = conversation.peerName ?? conversation.title;
  return act(async () => root.render(<ChatDetailsScreen conversation={conversation} name={name} {...go} {...props} />));
}
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function tap(id: string) {
  const found = byId(id);
  if (!found) throw new Error(`Nothing has the id ${id}`);
  await act(async () => found.click());
}
async function press(label: string) {
  const found = [...host.querySelectorAll<HTMLElement>(`[aria-label="${label}"]`)].at(-1);
  if (!found) throw new Error(`Nothing is called ${label} in ${host.innerHTML}`);
  await act(async () => found.click());
}
const has = (...ids: string[]) => ids.map((id) => !!byId(id));

describe("who sees what", () => {
  it.each([
    ["owner", [true, true, true, true]],
    ["moderator", [true, true, false, true]],
    ["member", [false, false, false, true]],
    ["viewer", [false, false, false, true]],
  ])("shows a %s only the rows that the server allows", async (mine, seen) => {
    await show(mine);
    // Whether messages may leave the chat is in the chat settings; the export is only for its owner
    expect(has("details-add-people", "details-archive", "details-export", "details-leave")).toEqual(seen);
    expect(byId("details-block")).toBeNull();
  });

  it.each([
    ["owner", [true, true, true]],
    ["moderator", [false, false, false]], // Neha is the owner then
    ["member", [false, false, false]],
  ])("opens a person for a %s with the right rows", async (mine, seen) => {
    await show(mine);
    await press(mine === "owner" ? "Neha Rao, Moderator" : "Neha Rao, Owner");
    expect(byId("person-message")).toBeTruthy();
    expect(has("person-role", "person-owner", "person-remove")).toEqual(seen);
  });

  it("lets a moderator change a person but not hand the chat over", async () => {
    await show("moderator");
    await press("Dev Kulkarni, Can only read");
    expect(has("person-role", "person-owner", "person-remove")).toEqual([true, false, true]);
  });

  it("has no call buttons without the right to call", async () => {
    await show("viewer", group, { onCall: undefined });
    expect(has("details-audio", "details-video", "details-search", "details-mute")).toEqual([false, false, true, true]);
  });
});

describe("a group", () => {
  it("says who is in it, with a word for each role", async () => {
    await show("owner");
    expect(host.textContent).toContain("Group, 3 people");
    expect(host.textContent).toContain("People, 3");
    expect([...host.querySelectorAll('[data-testid="details-person"]')].map((row) => row.getAttribute("aria-label"))).toEqual([
      "You, Owner", "Neha Rao, Moderator", "Dev Kulkarni, Can only read",
    ]);
  });

  it("says for every other person if they are here or when they were last here", async () => {
    const at = new Date();
    at.setHours(0, 5, 0, 0);
    env.there = { me: { status: "online" }, neha: { status: "online" }, dev: { status: "away", lastSeenAt: at.toISOString() } };
    await show("owner");
    expect([...host.querySelectorAll('[data-testid="details-person"]')].map((row) => row.getAttribute("aria-label"))).toEqual([
      "You, Owner", "Neha Rao, Moderator, Online", "Dev Kulkarni, Can only read, Last seen today at 12:05 am",
    ]);
  });

  it("shows the first 30 of many people and counts all of them, then everybody with one tap", async () => {
    await show("owner");
    const members = Array.from({ length: 45 }, (_, at) => ({
      userId: at ? `u${at}` : "me", role: at ? "member" : "owner", epoch: 1,
    }));
    env.meta = { ...env.meta, conversation: { ...group, id: "many" }, members };
    await act(async () =>
      root.render(<ChatDetailsScreen key="many" conversation={{ ...group, id: "many" }} name="Many" {...go} />),
    );
    const rows = () => host.querySelectorAll('[data-testid="details-person"]').length;
    expect(host.textContent).toContain("People, 45");
    expect(rows()).toBe(30);
    expect(byId("details-leave")).toBeTruthy(); // nobody scrolls past everybody to leave
    await tap("details-all-people");
    expect(rows()).toBe(45);
    expect(byId("details-all-people")).toBeNull();
  });

  it("calls, searches and goes back", async () => {
    await show("owner");
    await tap("details-audio");
    expect(go.onCall).toHaveBeenCalledWith("audio");
    await tap("details-search");
    expect(go.onSearch).toHaveBeenCalled();
    await press("Back to chat");
    expect(go.onBack).toHaveBeenCalled();
  });

  it("leaves after the owner chose the next owner", async () => {
    await show("owner");
    await tap("details-leave");
    await press("Neha Rao");
    await press("Leave");
    expect(env.request).toHaveBeenCalledWith("/companies/c/conversations/r/leave", "POST", { transferTo: "neha" });
    expect(go.onLeft).toHaveBeenCalled();
  });
});

describe("a direct chat", () => {
  it("shows the person, when they were there, and Block as the last row", async () => {
    await show("member", direct, { presence: { status: "online" } });
    expect(host.textContent).toContain("Finance");
    expect(host.textContent).toContain("Online now");
    expect(has("details-leave", "details-person", "details-access")).toEqual([false, false, false]);
    await tap("details-who-sees");
    expect(go.onLastSeen).toHaveBeenCalled();
    await press("Block Dev");
    expect(host.textContent).toContain("Dev is not told.");
    await press("Block");
    expect(env.request).toHaveBeenCalledWith("/companies/c/communication/blocks", "POST", { userId: "dev", blocked: true });
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Dev is blocked" });
  });

  it("unblocks without a question", async () => {
    await show("member", { ...direct, blockedByYou: true, postingBlocked: true });
    await press("Unblock Dev");
    expect(env.request).toHaveBeenCalledWith("/companies/c/communication/blocks", "POST", { userId: "dev", blocked: false });
  });

  it("says the last time in words, and nothing made up", () => {
    const now = new Date(2026, 5, 10, 12);
    const at = (date: Date) => ({ status: "offline" as const, lastSeenAt: date.toISOString() });
    expect(seenWords(at(new Date(2026, 5, 9, 17, 40)), now)).toBe("Yesterday at 5:40 pm");
    expect(seenWords(at(new Date(2026, 5, 10, 9, 5)), now)).toBe("Today at 9:05 am");
    expect(seenWords(undefined, now)).toBe("Not known now");
  });
});

describe("the parts of the old details sheet", () => {
  const permissions = { manage: true, invite: true, joined: true } as Conversation["permissions"];
  const channel = { ...group, kind: "channel", externalShared: true, topic: "Slab 4", permissions } as Conversation;

  it.each([
    ["details-recordings", "Recordings of today.Transcripts of today."],
    ["details-sessions", "Sessions of today."],
    ["details-channel", "Topic"],
  ])("opens %s", async (row, words) => {
    await show("owner", channel);
    expect(host.textContent).not.toContain(words);
    await tap(row);
    expect(host.textContent).toContain(words);
  });

  it("closes the sheet of the sessions and opens the page of the webinar", async () => {
    await show("owner", channel);
    await tap("details-sessions");
    await tap("details-webinar");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/meeting/webinar", params: { company: "c", id: "r" } });
    expect(host.textContent).not.toContain("Sessions of today.");
  });

  it.each(["settings", "access", "automations", "guests", "export"])("opens the page %s of the channel", async (name) => {
    await show("owner", channel);
    await tap(`details-${name}`);
    expect(env.push).toHaveBeenLastCalledWith({ pathname: `/chat/${name}`, params: { id: "r", company: "c" } });
  });

  it("opens the files and boards over the chat, and keeps a favourite", async () => {
    await show("owner", channel);
    await tap("details-files");
    expect(env.openPage).toHaveBeenLastCalledWith({ page: "boards", conversationId: "r" });
    await tap("details-work");
    expect(env.openPage).toHaveBeenLastCalledWith({ page: "work" });
    await press("Favourite, It stands at the top of your chats");
    expect(env.favourite).toHaveBeenCalledWith("r", true);
  });

  it("opens the receipts of a group, and threads, pinned messages and polls over the chat", async () => {
    await show("owner");
    await tap("details-receipts");
    expect(host.textContent).toContain("Always on. People in private chats and in groups of up to 8 people can see when you have read");
    expect(host.textContent).not.toContain("This chat has more people");
    for (const row of ["details-threads", "details-pinned", "details-requests"]) await tap(row);
    expect(env.openTool.mock.calls).toEqual([
      ["r", { kind: "threads" }],
      ["r", { kind: "pinned" }],
      ["r", { kind: "requests" }],
    ]);
  });

  it("says that a large group shows nobody who has read, and has no such row for a channel", async () => {
    const more = Array.from({ length: 6 }, (_, index) => ({ userId: `p${index}`, role: "member", epoch: 1 }));
    await show("owner", group, {}, more); // nine people
    await tap("details-receipts");
    expect(host.textContent).toContain("This chat has more people, so nobody sees it here.");
    await act(async () => root.render(null));
    await show("owner", { ...group, kind: "channel" } as Conversation);
    expect(byId("details-receipts")).toBeNull();
  });
});
