// @vitest-environment happy-dom
// Connect 2.0 T022 on phones: the open thread's follow state, unread replies
// and forum topic controls, and the thread (forum topic) list with following,
// tag and status filters and cursor paging, as on the web.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { NativeThreadControls, NativeThreadList } from "./ThreadSheets";

vi.mock("./GluestackUI", () => ({
  Box: ({ children, accessibilityLabel }: any) =>
    createElement("div", { "aria-label": accessibilityLabel }, children),
  Text: ({ children, accessibilityRole }: any) =>
    createElement("span", { role: accessibilityRole }, children),
  Pressable: ({ children, onPress, accessibilityLabel }: any) =>
    createElement("button", { onClick: onPress, "aria-label": accessibilityLabel }, children),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, accessibilityLabel, selected, disabled, busy }: any) =>
    createElement(
      "button",
      {
        onClick: onPress,
        "aria-label": accessibilityLabel ?? title,
        "aria-pressed": !!selected,
        disabled: !!disabled || !!busy,
      },
      title,
    ),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});
async function render(node: React.ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
}
const button = (name: string) =>
  [...host!.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name);
const settle = () => act(async () => {});

const summary = (extra: Record<string, unknown> = {}) => ({
  rootId: "m1",
  replyCount: 150,
  lastReplySequence: 151,
  participantIds: ["peer"],
  following: true,
  followState: "participating" as const,
  unread: 4,
  readSequence: 10,
  tags: [] as string[],
  resolved: false,
  revision: 1,
  forum: false,
  canFollow: true,
  canEdit: false,
  ...extra,
});
const rootMessage = {
  id: "m1",
  conversationId: "chat",
  body: "How do we book the site visit?",
  sequence: 1,
  revision: 1,
  removed: false,
  senderId: "peer",
  mediaIds: [],
  replyToId: "",
  createdAt: "2026-10-10T09:00:00Z",
};

it("shows replies, unread and follow state and unfollows through the server", async () => {
  let current = summary();
  const command = vi.fn(async (path: string, _method: string, body?: any) => {
    expect(path).toBe("/messages/m1/thread/follow");
    current = summary({ following: body.following, followState: "unfollowed", unread: 0 });
    return { thread: current };
  });
  function Harness() {
    return createElement(NativeThreadControls, {
      summary: current,
      offeredTags: [],
      command: command as any,
      onSummary: (next) => {
        current = next as any;
        void act(() => root!.render(createElement(Harness)));
      },
    });
  }
  await render(createElement(Harness));
  expect(host!.textContent).toContain("150 replies · Following (you take part)");
  expect(host!.textContent).toContain("4 unread replies");
  const toggle = button("Unfollow thread")!;
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  await act(async () => toggle.click());
  await settle();
  expect(command).toHaveBeenCalledWith("/messages/m1/thread/follow", "POST", { following: false });
  expect(button("Follow thread")!.getAttribute("aria-pressed")).toBe("false");
  expect(host!.textContent).toContain("150 replies · Not following");
});

it("offers no follow toggle without room delivery and read-only tags to readers", async () => {
  await render(
    createElement(NativeThreadControls, {
      summary: summary({ canFollow: false, forum: true, tags: ["bug"], following: false, unread: 0 }),
      offeredTags: ["bug", "question"],
      command: vi.fn() as any,
      onSummary: () => {},
    }),
  );
  expect(button("Follow thread")).toBeUndefined();
  expect(button("Mark resolved")).toBeUndefined();
  expect(host!.textContent).toContain("#bug");
  expect(button("Topic tag question")).toBeUndefined();
});

it("lets a topic editor tag and resolve with the expected revision", async () => {
  let current = summary({ forum: true, canEdit: true });
  const command = vi.fn(async (_path: string, _method: string, body: any) => {
    current = summary({
      forum: true,
      canEdit: true,
      tags: body.tags ?? current.tags,
      resolved: body.resolved ?? current.resolved,
      revision: current.revision + 1,
    });
    return { thread: current };
  });
  function Harness() {
    return createElement(NativeThreadControls, {
      summary: current,
      offeredTags: ["bug", "question"],
      command: command as any,
      onSummary: (next) => {
        current = next as any;
        void act(() => root!.render(createElement(Harness)));
      },
    });
  }
  await render(createElement(Harness));
  await act(async () => button("Topic tag question")!.click());
  await settle();
  expect(command).toHaveBeenLastCalledWith("/messages/m1/thread", "PATCH", {
    expectedRevision: 1,
    tags: ["question"],
  });
  expect(button("Topic tag question, applied")!.getAttribute("aria-pressed")).toBe("true");
  await act(async () => button("Mark resolved")!.click());
  await settle();
  expect(command).toHaveBeenLastCalledWith("/messages/m1/thread", "PATCH", {
    expectedRevision: 2,
    resolved: true,
  });
  expect(button("Reopen topic")).toBeTruthy();
  expect(host!.textContent).toContain("Resolved");
});

it("shows the latest topic state after a conflicting change", async () => {
  let current = summary({ forum: true, canEdit: true });
  const command = vi.fn(async (_path: string, method: string) => {
    if (method === "PATCH") throw Object.assign(Error("This topic changed."), { status: 409 });
    return { thread: summary({ forum: true, canEdit: true, resolved: true, revision: 3 }) };
  });
  function Harness() {
    return createElement(NativeThreadControls, {
      summary: current,
      offeredTags: [],
      command: command as any,
      onSummary: (next) => {
        current = next as any;
        void act(() => root!.render(createElement(Harness)));
      },
    });
  }
  await render(createElement(Harness));
  await act(async () => button("Mark resolved")!.click());
  await settle();
  expect(command).toHaveBeenLastCalledWith("/messages/m1/thread", "GET");
  expect(button("Reopen topic")).toBeTruthy();
  expect(host!.querySelector('[role="alert"]')?.textContent).toContain("Someone else changed this topic");
});

it("says older threads are still being prepared while the server backfills", async () => {
  const command = vi.fn(async () => ({ threads: [], hasMore: false, complete: false }));
  await render(
    createElement(NativeThreadList, {
      forum: false,
      forumTags: [],
      command: command as any,
      names: {},
      preview: (m) => m.body,
      onOpen: vi.fn(),
    }),
  );
  await settle();
  expect(host!.textContent).toContain("Older threads are still being prepared");
});

it("lists forum topics with filters, pages by cursor without duplicates and opens one", async () => {
  const command = vi.fn(async (path: string) => ({
    threads: [{ ...summary({ forum: true, tags: ["bug"], unread: 4 }), root: rootMessage }],
    cursor: "next",
    hasMore: path === "/threads",
  }));
  const onOpen = vi.fn();
  await render(
    createElement(NativeThreadList, {
      forum: true,
      forumTags: ["bug"],
      command: command as any,
      names: { peer: "Alex Kumar" },
      preview: (m) => m.body,
      onOpen,
    }),
  );
  await settle();
  const row = () =>
    [...host!.querySelectorAll("button")].filter((b) =>
      /^Open topic by Alex Kumar: How do we book the site visit\?\. 150 replies, 4 unread replies/.test(
        b.getAttribute("aria-label") ?? "",
      ),
    );
  expect(row()).toHaveLength(1);
  await act(async () => button("Load more topics")!.click());
  await settle();
  expect(command).toHaveBeenCalledWith("/threads?cursor=next", "GET");
  expect(row()).toHaveLength(1);
  await act(async () => button("Following")!.click());
  await settle();
  expect(command).toHaveBeenCalledWith("/threads?filter=following", "GET");
  await act(async () => button("Tag bug")!.click());
  await settle();
  await act(async () => button("Resolved")!.click());
  await settle();
  expect(command).toHaveBeenLastCalledWith("/threads?filter=following&tag=bug&resolved=true", "GET");
  await act(async () => row()[0].click());
  expect(onOpen).toHaveBeenCalledWith(rootMessage);
});

it("says so when the reader follows no thread", async () => {
  const command = vi.fn(async () => ({ threads: [], hasMore: false }));
  await render(
    createElement(NativeThreadList, {
      forum: false,
      forumTags: [],
      command: command as any,
      names: {},
      preview: (m) => m.body,
      onOpen: () => {},
    }),
  );
  await settle();
  expect(host!.textContent).toContain("No threads yet.");
  await act(async () => button("Following")!.click());
  await settle();
  expect(host!.textContent).toContain("You are not following any threads here.");
  expect(button("Tag bug")).toBeUndefined();
});
