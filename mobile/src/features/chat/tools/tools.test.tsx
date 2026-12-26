// @vitest-environment happy-dom
// U-CHAT-16, C-CHAT-26, C-CHAT-27: messages for later, saved and pinned messages, polls and decisions.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOST_ROOM_LABEL,
  scheduledCancelPath,
  scheduledDismissPath,
  scheduledListPath,
  scheduledStore,
  type ScheduledMessage,
} from "../../../../../shared/communication/scheduling";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { ScheduledCards } from "../later/ScheduledCards";
import { ScheduledMessagesScreen } from "../later/ScheduledMessagesScreen";
import { ScheduleSheet } from "../later/ScheduleSheet";
import { NOT_SENT_REASONS, notSentWords, zoneChoices, zoneName } from "../later/times";
import { ChatRequestCard } from "../polls/ChatRequestCard";
import { ChatRequestForm } from "../polls/ChatRequestForm";
import { ChatRequestsScreen } from "../polls/ChatRequestsScreen";
import { draftProblems, draftRequest, resultOf, type RequestDraft } from "../polls/requests";
import type { ChatAnswer, ChatRequest } from "../polls/useChatRequests";
import { SavedMessagesScreen, type SavedInChat } from "../saved/SavedMessagesScreen";
import { ToolActions } from "../slots/ToolActions";
import { ToolPages } from "../slots/ToolPages";

const env = vi.hoisted(() => ({ say: vi.fn(), request: vi.fn(), strip: null as any, keys: 0, kinds: [] as string[], workspace: {} as any }));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (fn: () => void) => useEffect(fn, [fn]) };
});
vi.mock("../../../client", () => ({ client: { endpoint: "https://fixture.test", generation: 1, request: env.request } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("../../ai/localhelp/LocalHelp", () => ({
  LocalHelp: ({ choices }: any) =>
    createElement("output", {}, JSON.stringify(choices.map(({ source }: any) => source))),
}));
vi.mock("../../ai/localhelp/useOfferedKinds", () => ({ useOfferedKinds: () => ({ kinds: env.kinds }) }));
vi.mock("../../../ui/copyText", () => ({ copyText: vi.fn() }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.workspace }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => undefined }));
vi.mock("../../shell/LeaveForm", () => ({ LeaveForm: () => null }));
vi.mock("../../shell/PageFrame", () => ({ isOffline: (strip: unknown) => !!strip }));
vi.mock("../../shell/useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: vi.fn() }),
  openNetworkSettings: vi.fn(),
}));
vi.mock("../MessageRow", () => ({ shortWords: (message: any) => message.body }));
vi.mock("../logic/useMessageActions", () => ({ messageRights: () => ({ canPin: true }) }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, error, actions }: any) =>
    open ? createElement("section", { role: "dialog" }, createElement("h2", {}, title), error, children, actions) : null,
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

const NOW = "2026-12-24T08:00:00Z"; // 1:30 pm in India
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.request.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  env.strip = null;
  env.kinds = [];
  env.workspace = {
    company: "c",
    foreground: true,
    session: { user: { id: "me" } },
    conversations: [{ id: "r", kind: "group", title: "Site team" }],
    work: {
      company: { timezone: "Asia/Kolkata" },
      me: { role: "member" },
      people: [
        { id: "me", name: "Founder", active: true, role: "member" },
        { id: "aditi", name: "Aditi Rao", active: true, role: "member" },
      ],
    },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  scheduledStore.clear();
  vi.useRealTimers();
});
const show = (node: ReactNode) => act(async () => root.render(node));
const find = (start: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label], [role=button]")].find((one) =>
    (one.getAttribute("aria-label") ?? one.textContent ?? "").startsWith(start),
  );
const press = (start: string) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 1000); // two taps in one moment count as one
    const found = find(start);
    if (!found) throw new Error(`Nothing says "${start}" in ${host.innerHTML}`);
    found.click();
  });
const type = (label: string, words: string) =>
  act(async () => {
    const field = find(label) as HTMLInputElement | undefined;
    if (!field) throw new Error(`No field "${label}"`);
    const kind = field.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

const message: Message = {
  id: "m1", conversationId: "r", body: "The gate is closed on Friday", sequence: 1, revision: 3, removed: false,
  senderId: "aditi", mediaIds: [], replyToId: "", createdAt: "2026-12-24T06:00:00Z",
};
const room = { id: "r", kind: "group", title: "Site team", public: false } as unknown as Conversation;
const members = ["me", "aditi"].map((userId) => ({ userId, role: "member", active: true, historyFromSequence: 1 }));

describe("messages for later", () => {
  const row = (more: Partial<ScheduledMessage> = {}): ScheduledMessage => ({
    id: "s1", conversationId: "r", clientMessageId: "k", body: "Good morning", mentionIds: [], mentionAll: false,
    replyToId: "", sendAt: "2026-12-24T09:00:00.000Z", timeZone: "Asia/Kolkata", localTime: "2026-12-24T14:30",
    status: "scheduled", version: 1, createdAt: NOW, updatedAt: NOW, ...more,
  });

  it("refuses less than one minute ahead", async () => {
    const onSubmit = vi.fn(async () => undefined);
    const now = row({ localTime: "2026-12-24T13:30", sendAt: "2026-12-24T08:00:00.000Z" });
    await show(<ScheduleSheet message={now} row={now} onSubmit={onSubmit} onClose={vi.fn()} />);
    await press("Save");
    expect(host.textContent).toContain("Pick a time at least one minute from now.");
    expect(onSubmit).not.toHaveBeenCalled();
    await show(<ScheduleSheet key="later" message={row()} row={row()} onSubmit={onSubmit} onClose={vi.fn()} />);
    await press("Save");
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ zone: "Asia/Kolkata", choice: expect.objectContaining({ sendAt: "2026-12-24T09:00:00.000Z" }) }),
      "Good morning",
    );
  });

  it("refuses a time that the clocks skip, and asks which one when it comes twice", async () => {
    const onSubmit = vi.fn(async () => undefined);
    const newYork = { timeZone: "America/New_York" };
    const skipped = row({ ...newYork, localTime: "2027-03-14T02:30", sendAt: "2027-03-14T07:30:00.000Z" });
    await show(<ScheduleSheet message={skipped} row={skipped} onSubmit={onSubmit} onClose={vi.fn()} />);
    await press("Save");
    expect(host.textContent).toContain("That time does not exist in this time zone");
    // An instant that is neither of the two: nothing is chosen for the person
    const twice = row({ ...newYork, localTime: "2027-11-07T01:30", sendAt: "2027-11-07T09:00:00.000Z" });
    await show(<ScheduleSheet key="twice" message={twice} row={twice} onSubmit={onSubmit} onClose={vi.fn()} />);
    await press("Save");
    expect(host.textContent).toContain("That time happens twice in this time zone.");
    expect(onSubmit).not.toHaveBeenCalled();
    await press("The second time");
    await press("Save");
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        zone: "America/New_York",
        local: "2027-11-07T01:30",
        choice: expect.objectContaining({ sendAt: "2027-11-07T06:30:00.000Z" }),
      }),
      "Good morning",
    );
  });

  it("cancels with the version, also where this person cannot write any more", async () => {
    env.request.mockResolvedValue({ scheduledMessage: row({ status: "cancelled", version: 4 }) });
    await show(<ScheduledCards company="c" storeKey="k" rows={[row({ version: 3 })]} canEdit={() => false} />);
    expect(find("Edit")).toBeUndefined();
    await press("Cancel Good morning");
    expect(posts()).toHaveLength(0);
    await press("Do not send");
    expect(posts()).toEqual([["/companies/c" + scheduledCancelPath("s1"), "POST", { expectedVersion: 3 }]]);
    expect(env.say).toHaveBeenLastCalledWith({ kind: "done", title: "Message cancelled", detail: "It is not sent." });
  });

  it("says so when the time came first, and reads the list again", async () => {
    env.request.mockImplementation(async (_path: string, method?: string) => {
      if (method !== "POST") return { scheduledMessages: [] };
      throw Object.assign(new Error("Conflict"), { status: 409, code: "scheduled_already_sent" });
    });
    await show(<ScheduledCards company="c" storeKey="k" rows={[row()]} canEdit={() => true} />);
    await press("Cancel Good morning");
    await press("Do not send");
    expect(host.textContent).toContain("Already sent: the scheduled time came first.");
    expect(env.request).toHaveBeenLastCalledWith("/companies/c" + scheduledListPath());
  });

  it("never names a chat that this person lost, and shows what failed first", async () => {
    env.workspace.conversations.push({ id: "lost", kind: "group", title: "Board secrets" });
    env.request.mockResolvedValue({
      scheduledMessages: [
        row({ id: "s1", roomAccessible: true }),
        row({ id: "s2", conversationId: "lost", body: "My own words", roomAccessible: false }),
        row({ id: "s3", body: "Too late", status: "failed", failureReason: "not_allowed", roomAccessible: true }),
      ],
    });
    const onOpenChat = vi.fn();
    await show(<ScheduledMessagesScreen onBack={vi.fn()} onOpenChat={onOpenChat} />);
    const words = host.textContent!;
    expect(words).toContain(`To ${LOST_ROOM_LABEL}`);
    expect(words).not.toContain("Board secrets");
    expect(words).toContain("To Site team");
    expect(words.indexOf("Too late")).toBeLessThan(words.indexOf("Good morning"));
    expect(find("Edit My own words")).toBeUndefined();
    expect(find("Cancel My own words")).toBeDefined();
    expect([...host.querySelectorAll('[aria-label="Open the chat"]')]).toHaveLength(2);
    await press("Open the chat");
    expect(onOpenChat).toHaveBeenCalledExactlyOnceWith("r");
  });

  it("has a simple sentence for each of the 10 reasons", () => {
    expect([...NOT_SENT_REASONS].sort()).toEqual([
      "access_changed", "account_inactive", "conflict", "delivery_failed", "external_shared", "mention_unavailable",
      "not_allowed", "rejected", "reply_unavailable", "room_unavailable",
    ]);
    const sentences = NOT_SENT_REASONS.map((reason) => notSentWords(reason));
    expect(new Set(sentences).size).toBe(10);
    for (const words of sentences) expect(words).toMatch(/^[A-Z][^_]+\.$/);
    expect(notSentWords("something_new")).toContain("did not say why");
  });

  it("names the zones in plain words, India first", () => {
    expect(zoneChoices("Asia/Calcutta", "Europe/Berlin").slice(0, 2)).toEqual(["Asia/Kolkata", "Europe/Berlin"]);
    expect(zoneName("Asia/Calcutta")).toBe("India");
  });

  it("shows a failed message with the reason and hides it", async () => {
    env.request.mockResolvedValue({});
    const failed = row({ status: "failed", failureReason: "room_unavailable" });
    await show(<ScheduledCards company="c" storeKey="k" rows={[failed]} canEdit={() => true} />);
    expect(host.textContent).toContain("Not sent");
    expect(host.textContent).toContain("You were not in this chat any more.");
    expect(find("Edit")).toBeUndefined();
    await press("Hide Good morning");
    expect(env.request).toHaveBeenCalledWith("/companies/c" + scheduledDismissPath("s1"), "POST", {});
  });

  it("says that no message waits", async () => {
    env.request.mockResolvedValue({ scheduledMessages: [] });
    await show(<ScheduledMessagesScreen onBack={vi.fn()} onOpenChat={vi.fn()} />);
    expect(host.textContent).toContain("No message waits");
  });
});

describe("saved, pinned and mentions", () => {
  const chat = (messages: Message[] = []): SavedInChat => ({
    conversation: "r", names: { aditi: "Aditi Rao" }, messages, hasMore: false, olderBusy: false, onOlder: vi.fn(), canPin: true,
  });

  it("has its own words for each empty list", async () => {
    env.request.mockResolvedValue({ messages: [] });
    await show(<SavedMessagesScreen chat={chat()} onBack={vi.fn()} onOpen={vi.fn()} />);
    expect(host.textContent).toContain("No saved messages");
    await press("Pinned");
    expect(env.request).toHaveBeenLastCalledWith("/companies/c/conversations/r/pins");
    expect(host.textContent).toContain("No pinned messages");
    await press("Mentions of me");
    expect(host.textContent).toContain("Nobody named you here");
  });

  it("opens a message in its chat and takes a reminder away", async () => {
    const onOpen = vi.fn();
    env.request.mockResolvedValue({ messages: [message], reminders: { m1: "2026-12-25T03:30:00Z" } });
    await show(<SavedMessagesScreen onBack={vi.fn()} onOpen={onOpen} />);
    expect(host.textContent).toContain("Reminder: ");
    await press("The gate is closed on Friday, from Aditi Rao");
    expect(onOpen).toHaveBeenCalledWith("r", "m1");
    await press("Change: The gate is closed");
    await press("Take the reminder away");
    expect(posts()).toEqual([["/companies/c/conversations/r/messages/m1/save", "POST", { saved: true }]]);
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "The reminder is away" });
  });

  it("takes saved messages away when they may not be read any more", async () => {
    const every = vi.spyOn(globalThis, "setInterval");
    env.request.mockResolvedValueOnce({ messages: [message] });
    await show(<SavedMessagesScreen onBack={vi.fn()} onOpen={vi.fn()} />);
    expect(host.textContent).toContain("The gate is closed on Friday");
    env.request.mockRejectedValue(new Error("You do not have access."));
    // The list is read again every 15 seconds
    await act(async () => (every.mock.calls.find(([, time]) => time === 15_000)![0] as () => void)());
    expect(host.textContent).not.toContain("The gate is closed on Friday");
    expect(host.textContent).toContain("You do not have access.");
    every.mockRestore();
  });

  it("shows only messages that name this person", async () => {
    env.request.mockResolvedValue({ messages: [] });
    const named = { ...message, id: "m2", body: "Please call me", mentionIds: ["me"] };
    await show(<SavedMessagesScreen chat={chat([message, named])} start="mentions" onBack={vi.fn()} onOpen={vi.fn()} />);
    expect(host.textContent).toContain("Please call me");
    expect(host.textContent).not.toContain("The gate is closed");
  });

  it("saves, pins and asks from the sheet of a message", async () => {
    env.request.mockResolvedValue({ records: [], responses: [] });
    const onDone = vi.fn();
    await show(
      <>
        <ToolPages
          conversation={room} members={members} names={{}} messages={[]} hasMore={false} olderBusy={false}
          onOlder={vi.fn()} canWrite onGoTo={vi.fn()} onOpenChat={vi.fn()} onSent={vi.fn()}
        />
        <ToolActions message={message} conversation={room} canWrite onDone={onDone} />
      </>,
    );
    // Not on this server
    expect(find("AI help")).toBeUndefined();
    await press("Save, Only you see it");
    await press("Pin, Everybody");
    expect(posts()).toEqual([
      ["/companies/c/conversations/r/messages/m1/save", "POST", { saved: true }],
      ["/companies/c/conversations/r/messages/m1/pin", "POST", { pinned: true, expectedRevision: 3 }],
    ]);
    expect(onDone).toHaveBeenCalledTimes(2);
    await press("Poll or question");
    expect(host.textContent).toContain("New poll or question");
    expect(host.textContent).toContain("For this message");
  });

  it("gives AI the words and the voice note of the message", async () => {
    env.kinds = ["summary", "transcript"];
    const pages = (chosen: Message) => (
      <>
        <ToolPages
          conversation={room} members={members} names={{}} messages={[]} hasMore={false} olderBusy={false}
          onOlder={vi.fn()} canWrite onGoTo={vi.fn()} onOpenChat={vi.fn()} onSent={vi.fn()}
        />
        <ToolActions key={chosen.body} message={chosen} conversation={room} canWrite onDone={vi.fn()} />
      </>
    );
    const recordings = [
      { id: "v1", fileName: "Voice note.m4a", kind: "audio" as const },
      { id: "v2", fileName: "Video.mp4", kind: "video" as const },
    ];
    await show(pages({ ...message, mediaIds: ["v1", "v2"], recordings }));
    await press("AI help");
    expect(JSON.parse(host.querySelector("output")!.textContent!)).toEqual([
      { conversationId: "r", expectedRevision: 3, kind: "message", id: "m1", selectedFieldSet: "body" },
      { conversationId: "r", expectedRevision: 3, kind: "voice_media", id: "v1", parentId: "m1", selectedFieldSet: "audio" },
    ]);
    // A photo alone has nothing to read
    await show(pages({ ...message, body: "p1", mediaIds: ["p1"] }));
    expect(find("AI help")).toBeUndefined();
  });
});

describe("a poll or decision from a link", () => {
  const record = (id: string, title: string): ChatRequest => ({
    id, anchorMessageId: "m1", title, body: "", revision: 1, kind: "ack", options: [], state: "open", createdBy: "me", dueAt: "",
  });
  const page = (recordId?: string) =>
    show(
      <ToolPages
        conversation={room} members={members} names={{}} messages={[]} hasMore={false} olderBusy={false}
        onOlder={vi.fn()} canWrite onGoTo={vi.fn()} onOpenChat={vi.fn()} onSent={vi.fn()} recordId={recordId}
      />,
    );

  it("opens only this one, once, and the next link opens the next one", async () => {
    env.request.mockImplementation(async (path: string) => ({
      record: record(path.split("/").at(-1)!, path.endsWith("p1") ? "Gate closed" : "Crane on Monday"),
      responses: [],
    }));
    await page("p1");
    expect(env.request.mock.calls[0]).toEqual(["/companies/c/conversations/r/records/p1"]);
    expect(host.textContent).toContain("Gate closed");
    expect(find("New poll or question")).toBeUndefined();
    await press("Back");
    expect(host.textContent).toBe("");
    await page("p1");
    expect(host.textContent).toBe("");
    await page("p2");
    expect(host.textContent).toContain("Crane on Monday");
    expect(host.textContent).not.toContain("Gate closed");
  });

  it("keeps the words of an open form when the server is down, and drops them with the right to see it", async () => {
    let status = 0;
    env.request.mockImplementation(async (_path: string, method?: string) => {
      if (method === "POST") return void (status = 503);
      if (status) throw Object.assign(new Error("Server answer"), { status });
      return {
        record: record("p1", "Team lunch"),
        responses: [{ recordId: "p1", revision: 1, userId: "me", response: "" }],
      };
    });
    const view = () =>
      show(
        <ChatRequestsScreen conversation="r" recordId="p1" names={{}} mayWrite onShowMessage={vi.fn()} onBack={vi.fn()} />,
      );
    env.workspace.recordEpoch = 1;
    await view();
    await press("Change the text");
    await type("Why do you change it?", "New place");
    await press("I have read it");
    expect(host.textContent).toContain("Server answer");
    expect((find("Why do you change it?") as HTMLInputElement).value).toBe("New place");
    status = 404;
    env.workspace = { ...env.workspace, recordEpoch: 2 };
    await view();
    expect(host.textContent).not.toContain("Team lunch");
    expect(host.textContent).toContain("This is not available any more.");
    expect(find("Why do you change it?")).toBeUndefined();
  });

  it("opens nothing without one", async () => {
    await page();
    expect(host.textContent).toBe("");
    expect(env.request).not.toHaveBeenCalled();
  });
});

describe("polls and decisions", () => {
  const draft = (more: Partial<RequestDraft> = {}): RequestDraft => ({
    kind: "poll", title: "Which day?", body: "", answers: ["Monday", "Tuesday"], people: ["me", "aditi"], decider: "",
    day: "", time: "18:00", ...more,
  });
  const problems = (more: Partial<RequestDraft>) =>
    draftProblems(draft(more), "Asia/Kolkata", Date.parse(NOW)).map(({ text }) => text);

  it("knows what is missing", () => {
    expect(problems({})).toEqual([]);
    expect(problems({ title: " " })).toEqual(["The first line is missing"]);
    expect(problems({ answers: ["Monday", " monday "] })).toEqual(["Give two different answers"]);
    expect(problems({ answers: ["Monday", "Tuesday", "Monday"] })).toEqual(["Two answers are the same"]);
    expect(problems({ people: [] })).toEqual(["Choose who answers"]);
    expect(problems({ kind: "decision" })).toEqual(["Choose who decides"]);
    expect(problems({ day: "2026-12-24", time: "13:00" })).toEqual(["The end is in the past"]);
    expect(problems({ day: "2026-12-24", time: "14:00" })).toEqual([]);
  });

  it("sends the end as a moment in the zone of the company, and nothing without a day", () => {
    const sent = (more: Partial<RequestDraft>) => draftRequest(draft(more), "Asia/Kolkata", { id: "m1", revision: 3 }, "k");
    expect(sent({ day: "2030-01-02", time: "10:00" })).toMatchObject({
      retryKey: "k", anchorMessageId: "m1", sourceRevision: 3, dueAt: "2030-01-02T04:30:00.000Z",
    });
    expect(sent({}).dueAt).toBe("");
  });

  it("sends nothing about a message that was removed while the form is open", async () => {
    env.request.mockResolvedValue({ records: [], responses: [] });
    const pages = (messages: Message[]) => (
      <>
        <ToolPages
          conversation={room} members={members} names={{}} messages={messages} hasMore={false} olderBusy={false}
          onOlder={vi.fn()} canWrite onGoTo={vi.fn()} onOpenChat={vi.fn()} onSent={vi.fn()}
        />
        <ToolActions message={message} conversation={room} canWrite onDone={vi.fn()} />
      </>
    );
    await show(pages([message]));
    await press("Poll or question");
    expect(host.textContent).toContain("For this message");
    await type("Question", "Which day?");
    await type("Answer 1", "Monday");
    await type("Answer 2", "Tuesday");
    await show(pages([{ ...message, removed: true, body: "" }]));
    expect(host.textContent).toContain("The message was removed. Nothing can be sent about it any more.");
    expect((find("Question") as HTMLInputElement).value).toBe("Which day?");
    await press("Send");
    expect(posts()).toEqual([]);
  });

  const form = (onSent = vi.fn(), source: Message | null = null) =>
    show(<ChatRequestForm conversation={room} members={members} names={{}} source={source} onSent={onSent} onBack={vi.fn()} />);

  it("needs two different answers, and a second try sends nothing twice", async () => {
    const onSent = vi.fn();
    let fails = true;
    env.request.mockImplementation(async (path: string) => {
      if (path.endsWith("/messages")) return { message: { id: "new", revision: 1 } };
      if (!fails) return { id: "record" };
      fails = false;
      throw new Error("The server is busy.");
    });
    await form(onSent);
    await type("Question", "Which day?");
    await type("Answer 1", "Monday");
    await press("Send");
    expect(env.say).toHaveBeenLastCalledWith({ kind: "missing", title: "Give two different answers" });
    expect(env.request).not.toHaveBeenCalled();
    await type("Answer 2", "Tuesday");
    await press("Send");
    expect(host.textContent).toContain("The server is busy.");
    expect(onSent).not.toHaveBeenCalled();
    await press("Send");
    const [words, first, second] = posts();
    expect(posts()).toHaveLength(3);
    expect(words[2]).toMatchObject({ body: "Which day?" });
    expect(first[0]).toBe("/companies/c/conversations/r/records");
    expect(first[2]).toMatchObject({
      kind: "poll", anchorMessageId: "new", sourceRevision: 1, options: ["Monday", "Tuesday"],
      recipientIds: ["me", "aditi"], reviewerId: "", dueAt: "",
    });
    expect(second[2]).toEqual(first[2]);
    expect(onSent).toHaveBeenCalledOnce();
  });

  it("needs another person for a decision", async () => {
    env.request.mockResolvedValue({ id: "record" });
    await form(vi.fn(), message);
    await press("Decision");
    await type("What must be decided?", "Order the steel");
    await press("Send");
    expect(env.say).toHaveBeenLastCalledWith({ kind: "missing", title: "Choose who decides" });
    await press("Who decides");
    expect(host.querySelector("[role=dialog]")!.textContent).not.toContain("Founder");
    await press("Aditi Rao");
    await press("Send");
    expect(posts()).toHaveLength(1);
    expect(posts()[0][2]).toMatchObject({ kind: "decision", anchorMessageId: "m1", sourceRevision: 3, reviewerId: "aditi", options: [] });
  });

  it("asks only people who can read the message", async () => {
    const more = ["later", "reader", "outside"].map((id) => ({ id, name: `${id} person`, active: true, role: "member" }));
    env.workspace.work.people.push(...more);
    const joined = [
      ...members,
      { userId: "later", role: "member", active: true, historyFromSequence: 10 }, // came after the message
      { userId: "reader", role: "viewer", active: true, historyFromSequence: 1 },
    ];
    const choices = async (open: boolean) => {
      await show(
        <ChatRequestForm
          conversation={{ ...room, public: open } as Conversation} members={joined} names={{}} source={message}
          onSent={vi.fn()} onBack={vi.fn()}
        />,
      );
      if (!host.querySelector("[role=dialog]")) {
        await press("Decision");
        await press("Who decides");
      }
      const words = host.querySelector("[role=dialog]")!.textContent!;
      return ["Founder", "Aditi Rao", "later person", "reader person", "outside person"].filter((name) => words.includes(name));
    };
    expect(await choices(false)).toEqual(["Aditi Rao"]);
    // In an open channel everybody can read it. A person who only reads never decides
    expect(await choices(true)).toEqual(["Aditi Rao", "later person", "outside person"]);
  });

  const poll: ChatRequest = {
    id: "p", anchorMessageId: "m1", title: "Which day?", body: "", revision: 2, kind: "poll", options: ["Monday", "Tuesday"],
    state: "open", createdBy: "aditi", dueAt: "",
  };
  const answer = (userId: string, response: string, revision = 2): ChatAnswer => ({ recordId: "p", revision, userId, response });
  const onAnswer = vi.fn(async () => true);
  const card = (item: ChatRequest, answers: ChatAnswer[]) =>
    show(
      <ChatRequestCard item={item} answers={answers} me="me" nameOf={() => "Aditi Rao"} mayAnswer onAnswer={onAnswer} />,
    );

  it("counts only the answers to the text of now", () => {
    const { asked, answered, count } = resultOf(poll, [answer("me", "Monday", 1), answer("me", ""), answer("aditi", "Tuesday")]);
    expect([asked, answered, count("Monday"), count("Tuesday")]).toEqual([2, 1, 0, 1]);
  });

  it("sends the first answer at once and asks before it changes", async () => {
    await card(poll, [answer("me", ""), answer("aditi", "Tuesday")]);
    expect(host.textContent).toContain("1 of 2 answered");
    await press("Monday");
    expect(onAnswer).toHaveBeenLastCalledWith("Monday");
    await card(poll, [answer("me", "Monday"), answer("aditi", "Tuesday")]);
    await press("Tuesday");
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Change your answer?");
    await press("Change it");
    expect(onAnswer).toHaveBeenLastCalledWith("Tuesday");
  });

  it("takes no answer after the end and shows the result", async () => {
    await card({ ...poll, dueAt: "2026-12-24T07:00:00Z" }, [answer("me", ""), answer("aditi", "Tuesday")]);
    expect(host.textContent).toContain("Closed");
    expect(host.querySelector("[role=radio]")).toBeNull();
    expect(find("Tuesday, 1 person")).toBeDefined();
  });
});
