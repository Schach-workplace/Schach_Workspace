// @vitest-environment happy-dom
// C-CHAT-24: the list of threads and topics, and who may mark a topic as resolved.
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_THREAD_FILTER,
  THREAD_LIST_INCOMPLETE_TEXT,
  type ThreadSummary,
} from "../../../../../shared/communication/threads";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { ThreadSlot, type ThreadSlotProps } from "../slots/ThreadSlot";
import { ThreadListScreen } from "./ThreadListScreen";
import { ThreadStatus } from "./ThreadStatus";
import { momentWords, replyCounts } from "./threadWords";

const env = vi.hoisted(() => ({ say: vi.fn(), command: vi.fn(), request: vi.fn(), strip: null as any }));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (fn: () => void) => useEffect(fn, [fn]) };
});
vi.mock("../../../client", () => ({ client: { endpoint: "https://fixture.test", generation: 1, request: env.request } }));
vi.mock("../../shell/PageFrame", () => ({ isOffline: (strip: unknown) => !!strip }));
vi.mock("../../shell/useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: vi.fn() }),
  openNetworkSettings: vi.fn(),
}));
vi.mock("../MessageRow", () => ({
  shortWords: (message: any) => message.body,
  MessageRow: ({ message, tools }: any) =>
    createElement(
      "button",
      { "aria-label": `Message ${message.id}`, onClick: () => tools.onOptions(message) },
      `${message.body}${message.replyToId ? " with a quote" : ""}`,
    ),
}));
vi.mock("../composer/MessageBox", () => ({
  MessageBox: ({ readOnly, scope }: any) => createElement("footer", {}, readOnly ?? `Message box of ${scope.threadRootId}`),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, error }: { open: boolean; title: string; children: ReactNode; error?: string }) =>
    open ? createElement("section", { role: "dialog" }, createElement("h2", {}, title), error, children) : null,
}));
vi.mock("../../../ui/icons", () => {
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

const first: Message = {
  id: "m1", conversationId: "r", body: "Which bolts for the podium?", sequence: 1, revision: 1, removed: false,
  senderId: "aditi", mediaIds: [], replyToId: "", createdAt: "2026-12-24T06:00:00Z",
};
const answer: Message = { ...first, id: "m2", body: "M16, grade 8.8.", sequence: 2, senderId: "me", replyToId: "m1" };
const summary = (more: Partial<ThreadSummary> = {}): ThreadSummary => ({
  rootId: "m1", replyCount: 3, lastReplySequence: 4, lastReplyAt: "2026-12-24T07:00:00Z", participantIds: [],
  following: false, followState: "none", unread: 0, readSequence: 0, tags: [], resolved: false, revision: 4,
  forum: true, canFollow: true, canEdit: false, ...more,
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.strip = null;
  let clock = Date.parse("2026-12-24T08:00:00Z");
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const show = (node: ReactNode) => act(async () => root.render(node));
const find = (start: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label], [role=button]")].find((one) =>
    (one.getAttribute("aria-label") ?? one.textContent ?? "").startsWith(start),
  );
const press = (start: string) =>
  act(async () => {
    const found = find(start);
    if (!found) throw new Error(`Nothing says "${start}" in ${host.innerHTML}`);
    found.click();
  });

describe("the list", () => {
  const onOpen = vi.fn();
  const onBack = vi.fn();
  function List({ forum }: { forum: boolean }) {
    const [filter, setFilter] = useState(DEFAULT_THREAD_FILTER);
    return (
      <ThreadListScreen
        forum={forum}
        tags={forum ? ["steel", "safety"] : []}
        names={{ aditi: "Aditi Rao" }}
        me="me"
        filter={filter}
        onFilter={setFilter}
        command={env.command}
        onOpen={onOpen}
        onBack={onBack}
      />
    );
  }

  it("asks the server for Following, Open and a tag, and opens a topic", async () => {
    env.command.mockResolvedValue({ threads: [{ ...summary({ following: true, unread: 2, tags: ["steel"] }), root: first }] });
    await show(<List forum />);
    expect(env.command).toHaveBeenLastCalledWith("/threads", "GET");
    await press("Following");
    expect(env.command).toHaveBeenLastCalledWith("/threads?filter=following", "GET");
    await press("Open");
    await press("Tag steel");
    expect(env.command).toHaveBeenLastCalledWith("/threads?filter=following&tag=steel&resolved=false", "GET");
    expect(find("Which bolts for the podium?")!.getAttribute("aria-label")).toMatch(
      /From Aditi Rao, 3 answers, last answer .*Open, Tags: steel, 2 new answers$/,
    );
    await press("Which bolts for the podium?");
    expect(onOpen).toHaveBeenCalledWith(first);
    await press("Tag steel");
    expect(env.command).toHaveBeenLastCalledWith("/threads?filter=following&resolved=false", "GET");
  });

  it("has its own words for no threads, none followed and no fit", async () => {
    env.command.mockResolvedValue({ threads: [] });
    await show(<List forum={false} />);
    expect(host.textContent).toContain("No threads yet");
    expect(find("Resolved")).toBeUndefined();
    await press("Following");
    expect(host.textContent).toContain("You do not follow a thread here");
    await act(async () => root.render(<List key="forum" forum />));
    await press("Resolved");
    expect(host.textContent).toContain("No topic fits");
  });

  it("says that it failed and reads again, and asks for internet", async () => {
    env.command.mockRejectedValueOnce(new Error("The server is busy."));
    env.command.mockResolvedValue({ threads: [] });
    await show(<List forum={false} />);
    expect(host.textContent).toContain("The server is busy.");
    await press("Try again");
    expect(host.textContent).toContain("No threads yet");
    env.strip = { state: "off" };
    env.command.mockRejectedValue(new Error("No internet."));
    await act(async () => root.render(<List key="offline" forum={false} />));
    expect(host.textContent).toContain("The threads need internet");
  });

  it("reads the next page behind the first one, and shows no thread twice", async () => {
    const one = { ...summary(), root: first };
    const two = { ...summary({ rootId: "m9" }), root: { ...first, id: "m9", body: "Who has the crane plan?" } };
    env.command.mockImplementation(async (path: string) =>
      path === "/threads" ? { threads: [one], cursor: "next", hasMore: true } : { threads: [one, two] },
    );
    await show(<List forum={false} />);
    await press("Show more");
    expect(env.command).toHaveBeenLastCalledWith("/threads?cursor=next", "GET");
    expect(host.querySelectorAll('[data-testid="thread-row"]')).toHaveLength(2);
    expect(host.textContent).toContain("Who has the crane plan?");
    expect(find("Show more")).toBeUndefined();
  });

  it("says that older threads may be missing while the server prepares them", async () => {
    env.command.mockResolvedValue({ threads: [{ ...summary(), root: first }], complete: false });
    await show(<List forum={false} />);
    expect(host.textContent).toContain(THREAD_LIST_INCOMPLETE_TEXT);
    env.command.mockResolvedValue({ threads: [{ ...summary(), root: first }] });
    await act(async () => root.render(<List key="complete" forum={false} />));
    expect(host.textContent).not.toContain(THREAD_LIST_INCOMPLETE_TEXT);
  });
});

describe("open or resolved", () => {
  const onSummary = vi.fn();
  const status = (more: Partial<ThreadSummary>) =>
    show(<ThreadStatus summary={summary(more)} offeredTags={["steel"]} command={env.command} onSummary={onSummary} />);

  it("offers it only to the author, the owner and a moderator", async () => {
    await status({ canEdit: false });
    expect(host.textContent).toContain("Open");
    expect(find("Mark as resolved")).toBeUndefined();
    expect(find("Tags")).toBeUndefined();
    await status({ canEdit: true });
    expect(find("Mark as resolved")).toBeDefined();
    await status({ canEdit: true, forum: false });
    expect(find("Mark as resolved")).toBeUndefined();
  });

  it("marks it, and tells it", async () => {
    env.command.mockResolvedValue({ thread: summary({ resolved: true, revision: 5 }) });
    await status({ canEdit: true });
    await press("Mark as resolved");
    expect(env.command).toHaveBeenCalledWith("/messages/m1/thread", "PATCH", { expectedRevision: 4, resolved: true });
    expect(onSummary).toHaveBeenCalledWith(expect.objectContaining({ resolved: true, revision: 5 }));
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Topic is resolved" });
  });

  it("puts a tag on, and says why when somebody was faster", async () => {
    env.command.mockRejectedValueOnce(Object.assign(new Error("Changed."), { status: 409 }));
    env.command.mockResolvedValueOnce({ thread: summary({ revision: 9 }) });
    await status({ canEdit: true });
    await press("Tags");
    await press("steel");
    expect(env.command.mock.calls[0]).toEqual(["/messages/m1/thread", "PATCH", { expectedRevision: 4, tags: ["steel"] }]);
    expect(host.textContent).toContain("Someone else changed this topic.");
    expect(env.say).not.toHaveBeenCalled();
    // The next try starts from the newest state
    expect(onSummary).toHaveBeenCalledWith(expect.objectContaining({ revision: 9 }));
  });

  it("stops following, and offers Follow only to people who can follow", async () => {
    env.command.mockResolvedValue({ thread: summary({ following: false, revision: 5 }) });
    await status({ canFollow: true, following: true });
    await press("Stop following");
    expect(env.command).toHaveBeenCalledWith("/messages/m1/thread/follow", "POST", { following: false });
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "You do not follow this now" });
    await status({ canFollow: false });
    expect(find("Follow")).toBeUndefined();
    expect(find("Stop following")).toBeUndefined();
  });
});

describe("one thread", () => {
  const room = { id: "r", kind: "channel", layout: "forum", forumTags: ["steel"] } as unknown as Conversation;
  const threads = (more: object = {}) =>
    ({
      thread: null, summary: null, closed: null, listOpen: false, olderBusy: false, setListOpen: vi.fn(), open: vi.fn(),
      close: vi.fn(), dismissClosed: vi.fn(), loadOlder: vi.fn(), summaryChanged: vi.fn(), ...more,
    }) as unknown as ThreadSlotProps["threads"];
  const onOptions = vi.fn();
  const onShowInChat = vi.fn();
  const chat = (more: object = {}) =>
    ({
      conversation: room, members: [], canMentionAll: false, readOnly: null, onSend: vi.fn(), onShowInChat,
      scope: { serverOrigin: "s", companyId: "c", userId: "me", conversationId: "r" },
      tools: { company: "c", conversation: "r", me: "me", names: {}, onOptions, onView: vi.fn(), onLink: vi.fn(), onBoard: vi.fn() },
      ...more,
    }) as unknown as ThreadSlotProps["chat"];
  const opened = { root: first, messages: [answer], hasOlder: false, olderCursor: "" };

  it("shows the first message, the answers and the message box of the thread", async () => {
    const all = threads({ thread: opened, summary: summary() });
    await show(<ThreadSlot threads={all} names={{}} chat={chat()} />);
    expect(host.textContent).toContain("Topic");
    expect(host.textContent).toContain("Which bolts for the podium?");
    expect(host.textContent).toContain("M16, grade 8.8.");
    expect(host.textContent).not.toContain("with a quote");
    expect(host.textContent).toContain("Message box of m1");
    // The actions get the answer with its first message
    await press("Message m2");
    expect(onOptions).toHaveBeenCalledWith(answer);
    await press("Show in the chat");
    expect(all.close).toHaveBeenCalled();
    expect(onShowInChat).toHaveBeenCalledWith("m1");
  });

  it("says why nobody can write, and that there are no answers yet", async () => {
    await show(
      <ThreadSlot
        threads={threads({ thread: { ...opened, messages: [] } })}
        names={{}}
        chat={chat({ readOnly: "This conversation is archived." })}
      />,
    );
    expect(host.querySelector("footer")!.textContent).toBe("This conversation is archived.");
    expect(host.textContent).toContain("No answers yet.");
  });

  it("says that the first message was removed", async () => {
    const all = threads({ closed: "removed" });
    await show(<ThreadSlot threads={all} names={{}} chat={chat()} />);
    expect(host.textContent).toContain("its first message was removed");
    await press("Back to the chat");
    expect(all.dismissClosed).toHaveBeenCalled();
  });

  it("opens a forum channel with its topics, and draws nothing for a normal chat", async () => {
    const all = threads();
    await show(<ThreadSlot threads={all} names={{}} chat={chat({ startWithList: true })} />);
    expect(all.setListOpen).toHaveBeenCalledWith(true);
  });
});

it("counts the answers of a message without the removed ones", () => {
  const counts = replyCounts([first, answer, { ...answer, removed: true }, answer]);
  expect(counts.get("m1")).toBe(2);
  expect(counts.has("m2")).toBe(false);
});

it("names the day only when it is not today", () => {
  const now = new Date(2026, 11, 24, 12);
  expect(momentWords(new Date(2026, 11, 24, 9, 5).toISOString(), now)).toBe("9:05 am");
  expect(momentWords(new Date(2026, 11, 23, 16).toISOString(), now)).toBe("Yesterday, 4:00 pm");
  expect(momentWords("", now)).toBe("");
});
