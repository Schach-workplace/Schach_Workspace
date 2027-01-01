// @vitest-environment happy-dom
// C-CHAT-09: the empty chat, the first line for people who joined later, the task button, the round arrow.
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Message } from "../shell/workspaceTypes";
import { MessageList, type MessageListProps } from "./MessageList";
import type { MessageTools } from "./MessageRow";
import type { ChatEntry } from "./parts/chatEntries";

vi.mock("../../client", () => ({ client: { endpoint: "https://fixture.test" } }));
vi.mock("./boards/LinkCard", () => ({ LinkCards: () => null }));
vi.mock("../meetings/MeetingInviteCard", () => ({ MeetingInviteCard: () => createElement("p", {}, "Meeting card") }));
vi.mock("./ChatPhoto", () => ({
  ChatPhoto: ({ caption, onOpen }: any) => createElement("div", { "aria-label": "Photo", onClick: onOpen }, caption),
}));
vi.mock("./VoiceNote", () => ({ VoiceNote: () => createElement("p", {}, "Voice note") }));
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
// Everything is drawn, in the order of the data
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    FlatList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent, ListEmptyComponent }: any) =>
      createElement(
        "main", {}, ListHeaderComponent,
        data.length ? data.map((item: ChatEntry, index: number) =>
          createElement("article", { key: item.id }, renderItem({ item, index }))) : ListEmptyComponent,
        ListFooterComponent,
      ),
  };
});

const message = (more: Partial<Message>): Message => ({
  id: "m1", conversationId: "r", body: "Hello", sequence: 1, revision: 1, removed: false, senderId: "aditi",
  mediaIds: [], replyToId: "", createdAt: "2026-12-24T06:00:00Z", ...more,
});
const tools: MessageTools = {
  company: "c", conversation: "r", foreground: true, me: "me", direct: true,
  names: { aditi: "Aditi Rao", me: "Rohan Mehta" }, receipts: null,
  tasks: [{ id: "t1", code: "SCH-1001", title: "Check the panels" }],
  original: () => undefined, roomTitle: () => undefined, playing: "",
  onPlay: vi.fn(), onOptions: vi.fn(), onGoTo: vi.fn(), onLink: vi.fn(), onLinkFailed: vi.fn(),
  onTask: vi.fn(), onView: vi.fn(), onBoard: vi.fn(),
};
const base: MessageListProps = {
  listRef: createRef(), entries: [], tools, canWrite: true, fromJoining: false, hasMore: false, olderBusy: false,
  onOlder: vi.fn(), newCount: 0, onNewest: vi.fn(), marked: "", scrolling: {},
  call: { onOpen: vi.fn(), onRecap: vi.fn() },
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const show = (more: Partial<MessageListProps> = {}) =>
  act(async () => root.render(<MessageList {...base} {...more} />));
const labels = () => [...host.querySelectorAll("[aria-label]")].map((one) => one.getAttribute("aria-label"));
const press = (start: string) =>
  act(async () => {
    const found = [...host.querySelectorAll<HTMLElement>("[aria-label]")]
      .find((one) => one.getAttribute("aria-label")!.startsWith(start));
    if (!found) throw new Error(`Nothing says "${start}" in ${host.innerHTML}`);
    found.click();
  });

it("has a friendly text in an empty chat", async () => {
  await show();
  expect(host.textContent).toContain("Say hello. Your first message starts the chat.");
  await show({ canWrite: false });
  expect(host.textContent).not.toContain("Say hello");
  expect(host.textContent).toContain("No messages yet");
  await show({ waits: true });
  expect(host.textContent).not.toContain("No messages yet");
});

it("tells people who joined later why the chat starts here, at its real start", async () => {
  await show({ entries: [message({})], fromJoining: true });
  expect(host.textContent).toContain("You see messages from the day you joined.");
  await show({ entries: [message({})], fromJoining: true, hasMore: true });
  expect(host.textContent).not.toContain("from the day you joined");
  await show({ entries: [message({})] });
  expect(host.textContent).not.toContain("from the day you joined");
});

it("offers a task only when this person can open it", async () => {
  await show({ entries: [message({ body: "SCH-1001 is ready" })] });
  await press("Open SCH-1001");
  expect(tools.onTask).toHaveBeenCalledWith("t1");
  await show({ entries: [message({ body: "SCH-9999 is ready" })] });
  expect(labels().some((label) => label?.startsWith("Open SCH"))).toBe(false);
});

it("puts one sign over the messages of a day, and names a person once", async () => {
  const group = { ...tools, direct: false };
  await show({
    tools: group,
    entries: [
      message({ id: "m3", createdAt: "2026-12-22T06:02:00Z" }),
      message({ id: "m2", createdAt: "2026-12-22T06:00:00Z" }),
      message({ id: "m1", createdAt: "2026-12-20T06:00:00Z" }),
    ],
  });
  expect(host.textContent?.match(/22 December/g)).toHaveLength(1);
  expect(host.textContent?.match(/20 December/g)).toHaveLength(1);
  expect(host.textContent?.match(/Aditi Rao/g)).toHaveLength(2);
});

it("shows the state of my message, without Seen while nobody has read it", async () => {
  const mine = message({ senderId: "me" });
  await show({ entries: [mine] });
  expect(host.textContent).toContain("Sent");
  await show({
    entries: [mine],
    tools: { ...tools, receipts: { available: true, members: [{ userId: "aditi", delivered: 1, read: 1 }] } as any },
  });
  expect(host.textContent).toContain("Seen");
});

it("quotes the first message of an answer and goes to it", async () => {
  await show({
    entries: [message({ id: "m2", replyToId: "m1", body: "Yes" })],
    tools: { ...tools, original: () => message({ body: "Is it ready?" }) },
  });
  const quote = host.querySelector<HTMLElement>('[data-testid="reply-quote"]')!;
  expect(quote.textContent).toBe("Aditi RaoIs it ready?");
  await act(async () => quote.click());
  expect(tools.onGoTo).toHaveBeenCalledWith("m1");
});

it("says that a file is gone, and opens one that is there", async () => {
  const file = message({ body: "drawings.pdf", mediaIds: ["f1"] });
  await show({ entries: [file] });
  await press("Aditi Rao: drawings.pdf");
  expect(tools.onView).toHaveBeenCalledWith(file, "f1");
  await show({ entries: [{ ...file, unavailableMediaIds: ["f1"] }] });
  expect(host.textContent).toContain("File is no longer available");
  // The sender deleted it from their storage
  await show({ entries: [{ ...file, deletedMediaIds: ["f1"] }] });
  expect(host.textContent).toContain("drawings.pdf");
  expect(host.textContent).toContain("This file was deleted");
});

it("shows the name of a document that came with words, and the words too", async () => {
  const file = message({ body: "Please check see-plan.pdf", mediaIds: ["f1"], documents: [{ id: "f1", fileName: "drawings.pdf", size: 2048 }] });
  await show({ entries: [file] });
  expect(host.textContent).toContain("drawings.pdf");
  expect(host.textContent).toContain("Please check see-plan.pdf");
});

it("marks the chosen messages, and a tap on a file then chooses it", async () => {
  const file = message({ body: "drawings.pdf", mediaIds: ["f1"] });
  await show({ entries: [message({ id: "m2", sequence: 2 }), file], tools: { ...tools, chosen: ["m2"] } });
  const chosen = host.querySelectorAll('[data-testid="chat-chosen"]');
  expect(chosen).toHaveLength(1);
  expect(chosen[0].textContent).toContain("Hello");
  await press("Aditi Rao: drawings.pdf");
  expect(tools.onOptions).toHaveBeenCalledWith(file);
  expect(tools.onView).not.toHaveBeenCalled();
});

it("shows the round arrow with the number of new messages", async () => {
  await show({ entries: [message({})] });
  expect(labels()).not.toContain("1 new message. Go to the newest");
  await show({ entries: [message({})], newCount: 1 });
  await press("1 new message. Go to the newest");
  expect(base.onNewest).toHaveBeenCalledTimes(1);
});

it("offers a recap only for a call whose words were written down", async () => {
  const call = { id: "call", kind: "audio", state: "ended", answered: true, createdBy: "aditi", createdAt: "2026-12-24T07:00:00Z" } as const;
  await show({ entries: [call] });
  expect(host.querySelector('[aria-label^="Recap of the voice call"]')).toBeNull();
  await show({ entries: [{ ...call, hasTranscript: true }] });
  const recap = host.querySelector<HTMLElement>('[aria-label^="Recap of the voice call"]')!;
  await act(async () => recap.click());
  expect(base.call.onRecap).toHaveBeenCalledTimes(1);
});

it("never calls back while no call can start, and marks the message of a link", async () => {
  const call = { id: "call", kind: "audio", state: "missed", createdBy: "aditi", createdAt: "2026-12-24T07:00:00Z" } as const;
  await show({ entries: [call, message({})], marked: "m1" });
  await press("Aditi Rao: Missed voice call");
  expect(base.call.onOpen).not.toHaveBeenCalled();
  expect(host.querySelector('[data-testid="chat-marked"]')?.textContent).toContain("Hello");
});

it("shows who reacted under the last bubble, and a tap opens the options", async () => {
  const onOptions = vi.fn();
  const reacted = message({ reactions: [{ emoji: "\u{1F44D}", count: 3, reacted: true }, { emoji: "\u{1F389}", count: 1, reacted: false }] });
  await show({ entries: [reacted, message({ id: "m2", sequence: 2 })], tools: { ...tools, onOptions } });
  const signs = host.querySelectorAll<HTMLElement>('[aria-label^="Reactions: "]');
  expect(signs).toHaveLength(1);
  expect(signs[0].getAttribute("aria-label")).toBe("Reactions: \u{1F44D} 3, also from you, \u{1F389} 1");
  await act(async () => signs[0].click());
  expect(onOptions).toHaveBeenCalledWith(reacted);
});
