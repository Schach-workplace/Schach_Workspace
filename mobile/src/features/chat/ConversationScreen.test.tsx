// @vitest-environment happy-dom
// C-CHAT-10: who cannot write here and why, the rows of the menu, and the way to the page of before.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXTERNAL_CHANNEL_NOTICE } from "../../../../shared/communication/externalChannels";
import { notAvailableText } from "../shell/accessRule";
import type { Conversation, Message } from "../shell/workspaceTypes";
import { ConversationScreen } from "./ConversationScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), canGoBack: vi.fn(() => true) },
  history: {} as any,
  strip: null as any,
  list: {} as any,
  jump: {} as any,
  level: { level: "all", default: "all", explicit: false } as any,
  save: vi.fn(),
  chooseReply: vi.fn(),
  call: vi.fn(),
  copy: vi.fn(),
  openThread: vi.fn(),
  capabilities: null as any,
  pages: {} as any,
  openWork: vi.fn(() => true),
  request: vi.fn(),
}));
vi.mock("expo-router", () => ({
  router: env.router,
  useFocusEffect: () => {},
  useNavigation: () => ({ getState: () => undefined }),
}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("../../client", () => ({ client: { endpoint: "https://fixture.test", generation: 1, request: env.request } }));
vi.mock("./boards/LinkCard", () => ({ LinkCards: () => null }));
vi.mock("../meetings/MeetingInviteCard", () => ({ MeetingInviteCard: () => null }));
vi.mock("../../messageFormat", () => ({ useMessageFormat: () => undefined, useConnectCapabilities: () => env.capabilities }));
vi.mock("../calls/engine/useRecordingConsent", () => ({
  useRecordingConsent: () => ({ ask: vi.fn(), view: null, answer: vi.fn() }),
}));
vi.mock("../calls/incoming/ConsentSheet", () => ({ ConsentSheet: () => null }));
vi.mock("./later/useSchedule", () => ({ useScheduledMessages: () => ({ key: "k", rows: [] }) }));
vi.mock("../../notifications", () => ({ loadRoomLevel: async () => env.level, saveRoomLevel: env.save }));
vi.mock("../shell/PageFrame", () => ({ isOffline: (strip: unknown) => !!strip }));
vi.mock("../shell/SwitchCompanySheet", () => ({
  SwitchCompanySheet: ({ open }: any) => (open ? createElement("p", {}, "Switch company") : null),
}));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip, retry: vi.fn() }) }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("./composer/MessageBox", () => ({
  MessageBox: ({ readOnly, reply, edit, onAttach }: any) =>
    createElement(
      "footer", {}, readOnly ?? "Message box", reply ? `Answer to ${reply.name}: ${reply.words}` : "",
      edit ? `Change: ${edit.text}` : "",
      createElement("button", { "aria-label": "Attach", onClick: onAttach }),
    ),
}));
vi.mock("./logic/useActivity", () => ({ useActivity: () => ({ typists: [], typing: "", status: "" }) }));
vi.mock("./logic/useConversationHistory", () => ({
  useConversationHistory: () => env.history,
  useHistoryEvents: () => {},
}));
vi.mock("./logic/useConversationRealtime", () => ({ useConversationRealtime: () => {} }));
vi.mock("./logic/useMessageJump", () => ({ useMessageJump: () => env.jump }));
vi.mock("./logic/useReceipts", () => ({
  useReadPosition: () => ({ listRef: { current: null }, newCount: 0 }),
  useReceipts: () => ({ receiptView: null, list: {}, showNewest: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("./logic/useSendMessage", () => ({ useSendMessage: () => ({ chooseReply: env.chooseReply, send: vi.fn() }) }));
vi.mock("./logic/useSentNotice", () => ({ useSentNotice: () => {} }));
vi.mock("../calls/start/useChatCall", () => ({ useChatCall: () => ({ call: env.call, starting: false, free: true }) }));
vi.mock("./logic/useThread", () => ({
  useThread: () => ({ sources: [], open: env.openThread, close: vi.fn(), setListOpen: vi.fn() }),
}));
vi.mock("./MessageList", () => ({
  MessageList: (props: any) => {
    env.list = props;
    return createElement("div", {}, `${props.entries.length} entries`, props.over?.children);
  },
}));
vi.mock("./parts/VoiceWaveforms", () => ({
  VoiceWaveforms: ({ children }: { children: ReactNode }) => children,
  useVoiceWaveform: () => null,
}));
vi.mock("./ChatPhoto", () => ({ ChatPhoto: () => null }));
vi.mock("./VoiceNote", () => ({ VoiceNote: () => null }));
vi.mock("./slots/AttachSlot", () => ({
  AttachSlot: () => null, AttachPages: () => null,
  AttachPanelSlot: ({ open }: any) => (open ? createElement("p", {}, `Panel ${open}`) : null),
}));
vi.mock("./slots/InCallSlot", () => ({ InCallSlot: () => null }));
vi.mock("./slots/ThreadSlot", () => ({ ThreadSlot: () => null }));
vi.mock("./emoji/MessageReactions", () => ({
  MessageReactions: ({ message, onMore, onDone }: any) =>
    createElement("p", {}, `Reactions of ${message.id}`, createElement("button", { onClick: onMore }, "Any emoji"), createElement("button", { onClick: onDone }, "Reacted")),
  ReactionDrawer: ({ message, onClose }: any) =>
    createElement("p", {}, `Drawer for ${message.id}`, createElement("button", { onClick: onClose }, "Close the drawer")),
}));
vi.mock("./forward/ForwardScreen", () => ({
  ForwardScreen: ({ messages, words }: any) =>
    createElement("p", {}, `Forward ${messages.map(({ id }: Message) => id).join(" ")}: ${words}`),
}));
vi.mock("./later/ScheduleSheet", () => ({ ScheduleSheet: () => null }));
vi.mock("./slots/ToolPages", () => ({ ToolPages: (props: any) => ((env.pages = props), null) }));
vi.mock("./slots/WorkPages", () => ({ WorkPages: () => null }));
vi.mock("./work/chatPages", () => ({ openChatPage: env.openWork, closeChatPage: vi.fn(), useCanOpenChatPages: () => false }));
vi.mock("./slots/ScheduledSlot", () => ({ ScheduledSlot: () => null }));
vi.mock("../ai/localhelp/LocalHelp", () => ({ LocalHelp: () => null }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../ui/copyText", () => ({ copyText: env.copy }));
vi.mock("./slots/DetailsSlot", () => ({ DetailsSlot: ({ open }: any) => (open ? createElement("p", {}, "Details of the chat") : null) }));
vi.mock("./slots/EmojiSlot", () => ({ EmojiSlot: () => null, emojiReady: true }));
vi.mock("./slots/ViewerSlot", () => ({
  ViewerSlot: ({ shown, onReply }: any) =>
    shown ? createElement("p", {}, `Viewer of ${shown.mediaId}, ${onReply ? "with" : "without"} an answer`) : null,
}));
vi.mock("./WaitingMessages", () => ({ WaitingMessages: () => null }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, children }: { open: boolean; title: string; children: ReactNode }) =>
    open ? createElement("section", { role: "dialog" }, createElement("h2", {}, title), children) : null,
}));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const room: Conversation = {
  id: "r", title: "Phoenix site team", kind: "group", public: false, archived: false, version: 1, forwarding: "none",
  permissions: { post: true, call: true, manage: false, editDetails: false, setPostingPolicy: false },
};
const message: Message = {
  id: "m1", conversationId: "r", body: "The slab is finished.", sequence: 1, revision: 1, removed: false,
  senderId: "aditi", mediaIds: [], replyToId: "", createdAt: "2026-12-24T06:00:00Z",
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  // Every look at the clock is one second later, so that no tap counts as a double tap
  let clock = Date.parse("2026-12-24T08:00:00Z");
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  env.router.canGoBack.mockReturnValue(true);
  env.strip = null;
  env.capabilities = null;
  env.jump = { start: vi.fn(), notice: "", dismissNotice: vi.fn(), onScrollToIndexFailed: vi.fn() };
  env.level = { level: "all", default: "all", explicit: false };
  env.w = {
    company: "c", selected: "r", foreground: true, onScreen: true, policyEpoch: 0, device: "d", call: null, actionError: "",
    session: { user: { id: "me" }, companies: [] }, conversations: [room], select: vi.fn(), refresh: vi.fn(),
    clearActionError: vi.fn(), invalidatePrivateViews: vi.fn(),
    work: { me: { id: "me", role: "member" }, people: [{ id: "aditi", name: "Aditi Rao" }], tasks: [] },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const show = (
  conversation: Conversation | null,
  more: { error?: string; role?: string; messageId?: string; recordId?: string; messages?: Message[] } = {},
) => {
  const mine = { userId: "me", role: more.role ?? "member", epoch: 1 };
  env.history = {
    conversation, mine, members: conversation ? [mine, { userId: "aditi", role: "member", epoch: 1 }] : [],
    messages: conversation ? (more.messages ?? [message]) : [], calls: [], hasMore: false, olderBusy: false, error: more.error ?? "",
    accessKey: "a", draftScope: { serverOrigin: "s", companyId: "c", userId: "me", conversationId: "r" },
    load: vi.fn(async () => {}), reload: vi.fn(), older: vi.fn(async () => {}), olderFailed: vi.fn(), sourceFailed: vi.fn(),
  };
  return act(async () => root.render(<ConversationScreen messageId={more.messageId} recordId={more.recordId} />));
};
const all = (start: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")!.startsWith(start));
const press = (start: string) =>
  act(async () => {
    const found = all(start).at(-1);
    if (!found) throw new Error(`Nothing says "${start}" in ${host.innerHTML}`);
    found.click();
  });
const menuRows = () => [...host.querySelectorAll('[role="dialog"] [role="button"]')].map((row) => row.textContent);

describe("a chat where nobody can write", () => {
  it.each<[string, Partial<Conversation>, string, string]>([
    ["archived", { archived: true }, "member", "This conversation is archived."],
    ["blocked", { postingBlocked: true }, "member", "Messaging and calls are unavailable"],
    ["announcement", { postingPolicy: "announcement", permissions: { ...room.permissions!, post: false, call: false } }, "member", "Only owners and moderators write here"],
    ["viewer", {}, "viewer", "You can read this chat but not write in it."],
  ])("says why: %s", async (_name, more, role, words) => {
    await show({ ...room, ...more }, { role });
    expect(host.querySelector("footer")!.textContent).toContain(words);
    expect(host.textContent).not.toContain("Message box");
    expect(all("Video call")).toHaveLength(0);
    expect(env.list.canWrite).toBe(false);

    // No Reply for a message
    await act(async () => env.list.tools.onOptions(message));
    expect(all("Reply")).toHaveLength(0);
    expect(all("More actions")).toHaveLength(1);
  });
});

describe("the menu", () => {
  it("has every row for a person who can write", async () => {
    await show(room);
    expect(host.textContent).toContain("2 people");
    await press("More");
    expect(menuRows()).toEqual([
      "Chat details", "Search in chat", "Mute alerts", "Schedule a meeting", "Ask AI",
    ]);
  });

  it("has no meeting for a viewer", async () => {
    await show(room, { role: "viewer" });
    await press("More");
    expect(menuRows().join()).not.toContain("Schedule a meeting");
  });

  it("opens a new meeting with this chat, and Ask AI", async () => {
    await show(room);
    await press("More");
    await press("Schedule a meeting");
    expect(env.router.push).toHaveBeenLastCalledWith({ pathname: "/meeting/new", params: { company: "c", conversation: "r" } });
    await press("More");
    await press("Ask AI");
    expect(env.router.push).toHaveBeenLastCalledWith({ pathname: "/ai-chat", params: { company: "c" } });
  });

  it("switches the alerts off, and says so the next time", async () => {
    env.save.mockResolvedValue({ level: "mute", default: "all", explicit: true });
    await show(room);
    await press("More");
    await press("Mute alerts");
    expect(host.textContent).toContain("A message that mentions you still arrives.");
    await press("Nothing");
    expect(env.save).toHaveBeenCalledWith("c", "r", "mute");
    expect(env.say).toHaveBeenLastCalledWith({ kind: "done", title: "Alerts are off" });
    env.level = { level: "mute", default: "all", explicit: true };
    await press("More");
    expect(host.querySelector("[role=dialog]")!.textContent).toContain("Alerts are off");
  });
});

describe("chosen messages", () => {
  const mine = { ...message, id: "m2", sequence: 2, senderId: "me", body: "Good work." };
  const choose = (one: Message) => act(async () => env.list.tools.onOptions(one));

  it("counts them, and a second tap lets go", async () => {
    await show(room, { messages: [message, mine] });
    await choose(message);
    expect(host.textContent).toContain("Reactions of m1");
    await choose(mine);
    expect(env.list.tools.chosen).toEqual(["m1", "m2"]);
    expect(host.querySelector('h1, [role="heading"]')?.textContent).toBe("2");
    // Only for one message
    for (const label of ["Reply", "Create a task", "More actions", "Reactions"]) expect(all(label)).toHaveLength(0);
    expect(host.textContent).not.toContain("Reactions of");
    await press("Copy");
    expect(env.copy).toHaveBeenCalledWith("The slab is finished.\nGood work.", "Messages", env.say);
    expect(env.list.tools.chosen).toEqual([]);
    expect(host.textContent).toContain("Phoenix site team");
  });

  it("floats the quick reactions over the message, and opens the drawer for any other emoji", async () => {
    await show(room, { messages: [message, mine] });
    await choose(message);
    expect(env.list.over.message.id).toBe("m1");
    const tap = (words: string) =>
      act(async () => [...host.querySelectorAll("button")].find((one) => one.textContent === words)!.click());
    await tap("Any emoji");
    expect(env.list.over).toBeUndefined();
    expect(host.textContent).toContain("Drawer for m1");
    await tap("Close the drawer");
    expect(env.list.over.message.id).toBe("m1");
    await tap("Reacted");
    expect(env.list.over).toBeUndefined();
    expect(env.list.tools.chosen).toEqual([]);
  });

  it("puts my old text back in the message box", async () => {
    await show(room, { messages: [message, mine] });
    await choose(mine);
    await press("More actions");
    await press("Edit");
    expect(host.querySelector("footer")!.textContent).toContain("Change: Good work.");
    expect(all("More actions")).toHaveLength(0);
  });

  it("opens the thread", async () => {
    await show(room);
    await choose(message);
    await press("More actions");
    await press("Open thread");
    expect(env.openThread).toHaveBeenCalledWith(message);
  });

  it("forwards them, or says why this chat does not allow it", async () => {
    env.capabilities = { forwarding: true };
    await show(room);
    await choose(message);
    await press("Forward");
    expect(env.say).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "This cannot be forwarded", detail: "The owner of this chat does not allow forwarding." }),
    );
    expect(host.textContent).not.toContain("Forward m1");
    await show({ ...room, forwarding: "selected" });
    await press("Forward");
    expect(host.textContent).toContain("Forward m1: The slab is finished.");
  });
});

describe("the pages over the chat", () => {
  it("goes to a message from saved messages and polls, and opens another chat", async () => {
    await show(room);
    expect(env.pages.canWrite).toBe(true);
    await act(async () => env.pages.onGoTo("m1"));
    expect(env.jump.start).toHaveBeenLastCalledWith("m1");
    await act(async () => env.pages.onOpenChat("x", "m9"));
    expect(env.w.select).toHaveBeenCalledWith("x");
    expect(env.router.replace).toHaveBeenLastCalledWith({
      pathname: "/chat/[id]", params: { id: "x", company: "c", messageId: "m9" },
    });
  });

  it("opens a board of a link, and the thread under a message", async () => {
    await show(room, { messages: [message, { ...message, id: "m2", sequence: 2, replyToId: "m1" }] });
    expect(env.list.tools.answers.get("m1")).toBe(1);
    await act(async () => env.list.tools.onThread(message));
    expect(env.openThread).toHaveBeenCalledWith(message);
    await act(async () => env.list.tools.onBoard({ conversationId: "r", boardId: "b" }));
    expect(env.openWork).toHaveBeenCalledWith({ page: "boards", conversationId: "r", boardId: "b" });
  });

  it("opens a poll or decision of a link", async () => {
    await show(room, { recordId: "p1" });
    expect(env.pages.recordId).toBe("p1");
  });

  it("asks to join in the place of the message box, only when the person cannot write yet", async () => {
    const open = { ...room, kind: "channel" as const, public: true };
    const permissions = { ...room.permissions!, joined: false, join: true };
    await show({ ...open, permissions: { ...permissions, post: false } });
    expect(all("Join")).not.toHaveLength(0);
    expect(host.textContent).not.toContain("Message box");
    env.request.mockResolvedValue({});
    await press("Join");
    expect(env.request).toHaveBeenCalledWith("/companies/c/conversations/r/join", "POST", {});
    expect(env.history.load).toHaveBeenCalled();
    await show({ ...open, permissions });
    expect(host.textContent).toContain("Message box");
  });
});

describe("a channel that people from outside read", () => {
  const outside: Conversation = { ...room, kind: "channel", externalShared: true };

  it("warns above the message box, only here and only a person who can write", async () => {
    await show(outside);
    expect(host.textContent).toContain(EXTERNAL_CHANNEL_NOTICE);
    await show(outside, { role: "viewer" });
    expect(host.textContent).not.toContain(EXTERNAL_CHANNEL_NOTICE);
    await show({ ...outside, externalShared: false });
    expect(host.textContent).toContain("Message box");
    expect(host.textContent).not.toContain(EXTERNAL_CHANNEL_NOTICE);
  });

  it("names a person from outside with the company", async () => {
    const guest = { ...message, senderId: "xguest_1", external: { name: "Vera Vendor", organization: "Vendor Ltd" } };
    await show(outside, { messages: [guest as Message] });
    expect(env.list.tools.names.xguest_1).toContain("Vera Vendor");
  });
});

describe("the page", () => {
  it("answers a message", async () => {
    await show(room);
    await act(async () => env.list.tools.onOptions(message));
    await press("Reply");
    expect(env.chooseReply).toHaveBeenCalledWith(message);
  });

  it("has everything here: files, details and photos never open the page of before", async () => {
    await show(room);
    await press("Attach");
    expect(host.textContent).toContain("Panel attach");
    await press("Attach");
    expect(host.textContent).not.toContain("Panel attach");
    await press("More");
    await press("Chat details");
    expect(host.textContent).toContain("Details of the chat");
    await act(async () => env.list.tools.onView(message, "photo"));
    expect(host.textContent).toContain("Viewer of photo");
    expect(env.router.push).not.toHaveBeenCalled();
  });

  it("searches in this chat on the list of chats", async () => {
    await show(room);
    await press("More");
    await press("Search in chat");
    expect(env.router.replace).toHaveBeenLastCalledWith({ pathname: "/(tabs)/chats", params: { company: "c", room: "r" } });
  });

  it("opens a photo over the chat, without an answer for a viewer", async () => {
    await show(room);
    await act(async () => env.list.tools.onView(message, "photo"));
    expect(host.textContent).toContain("Viewer of photo, with an answer");
    await show(room, { role: "viewer" });
    expect(host.textContent).toContain("Viewer of photo, without an answer");
  });

  it("goes once to the message of a link and marks it", async () => {
    await show(room, { messageId: "m1" });
    expect(env.jump.start.mock.calls).toEqual([["m1"]]);
    expect(env.list.marked).toBe("m1");
  });

  it("opens a link to another chat, and asks to switch for another company", async () => {
    await show(room);
    await act(async () => env.list.tools.onLink({ conversationId: "x", messageId: "m9" }));
    expect(env.w.select).toHaveBeenCalledWith("x");
    expect(env.router.replace).toHaveBeenCalledWith({
      pathname: "/chat/[id]", params: { id: "x", company: "c", messageId: "m9" },
    });
    await act(async () => env.list.tools.onLink({ companyId: "other", conversationId: "x", messageId: "m9" }));
    expect(host.textContent).toContain("Switch company");
  });

  it("shows nothing of a chat that this person cannot open", async () => {
    await show(null, { error: notAvailableText });
    expect(host.textContent).toContain("You cannot open this chat");
    expect(host.textContent).not.toContain("Phoenix site team");
    expect(host.querySelector("footer")).toBeNull();
    expect(all("More")).toHaveLength(0);
  });

  it("asks for internet when the chat was not read yet", async () => {
    env.strip = { state: "off" };
    await show(null);
    expect(host.textContent).toContain("This chat needs internet");
    expect(host.textContent).toContain("Not connected");
  });

  it("goes back to the page before, or to the list", async () => {
    await show(room);
    await press("Back to chats");
    expect(env.router.back).toHaveBeenCalledTimes(1);
    env.router.canGoBack.mockReturnValue(false);
    await show(room);
    await press("Back to chats");
    expect(env.router.replace).toHaveBeenCalledWith({ pathname: "/(tabs)/chats", params: { company: "c" } });
  });
});
