// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STALE_INTERACTIONS } from "../../../../../shared/communication/reactions";
import { RICH_TEXT_FORMAT } from "../../../../../shared/communication/richText";
import type { Message } from "../../shell/workspaceTypes";
import { messageRights, useMessageActions, useMessageReactions } from "./useMessageActions";

const env = vi.hoisted(() => ({ request: vi.fn(), share: vi.fn(async () => ({})) }));
vi.mock("../../../client", () => ({ client: { endpoint: "https://one.test", request: env.request } }));
vi.mock("react-native", () => ({ Share: { share: env.share } }));

const message: Message = {
  id: "m1",
  conversationId: "room",
  body: "Hello **team**",
  format: RICH_TEXT_FORMAT,
  sequence: 1,
  revision: 3,
  removed: false,
  senderId: "me",
  mediaIds: [],
  replyToId: "",
  createdAt: "2026-01-01T00:00:00Z",
};
const path = "/companies/c/conversations/room/messages/m1";
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.request.mockReset();
  env.request.mockResolvedValue({});
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

describe("messageRights", () => {
  const rights = (changes: Partial<Parameters<typeof messageRights>[0]> = {}) =>
    messageRights({
      conversation: { archived: false },
      message,
      members: [{ userId: "me", role: "member" }],
      me: "me",
      companyRole: "member",
      ...changes,
    });
  it("lets a person change only the own message, and pins only with a role", () => {
    expect(rights()).toEqual({ canManage: false, canEdit: true, canRemove: true, canReact: true, canPin: false });
    expect(rights({ message: { senderId: "alex" } })).toMatchObject({ canEdit: false, canRemove: false });
    expect(rights({ message: null })).toMatchObject({ canEdit: false, canRemove: false });
    expect(rights({ members: [{ userId: "me", role: "moderator" }] })).toMatchObject({ canManage: true, canPin: true });
  });
  it("lets readers of an announcement channel react and remove, not edit", () => {
    const permissions = {
      post: false, react: true, removeOwn: true, manage: false, editDetails: false, setPostingPolicy: false,
    };
    expect(rights({ conversation: { archived: false, permissions } })).toMatchObject({
      canEdit: false,
      canRemove: true,
      canReact: true,
    });
  });
  it("never lets anyone rewrite the words of an automation, only remove them", () => {
    const automation = { workflowId: "w", workflowName: "Intake" };
    expect(rights({ message: { senderId: "me", automation } })).toMatchObject({ canEdit: false, canRemove: true });
  });
  it("allows no reaction and no removing when an older server does not name them", () => {
    const permissions = { post: false, manage: false, editDetails: false, setPostingPolicy: false };
    expect(rights({ conversation: { archived: false, permissions } })).toMatchObject({
      canEdit: false,
      canRemove: false,
      canReact: false,
    });
  });
  it.each([
    { companyRole: "viewer" },
    { members: [{ userId: "me", role: "viewer" }] },
    { conversation: { archived: true } },
    { conversation: { archived: false, postingBlocked: true } },
  ])("allows nothing where a person only reads: %j", (changes) => {
    expect(rights(changes)).toMatchObject({ canEdit: false, canRemove: false, canReact: false, canPin: false });
  });
});

describe("useMessageActions", () => {
  let state: ReturnType<typeof useMessageActions>;
  const onRefresh = vi.fn(async () => {});
  const onDone = vi.fn();
  const onError = vi.fn();
  function Probe({ format, changes }: { format?: string; changes?: Partial<Message> }) {
    const actions = useMessageActions({
      company: "c",
      conversationId: "room",
      message: { ...message, ...changes },
      format,
      names: { alex: "Alex Roy", sam: "Sam Lee" },
      onRefresh,
      onDone,
      onError,
    });
    useLayoutEffect(() => {
      state = actions;
    });
    return null;
  }
  const render = (format?: string, changes?: Partial<Message>) =>
    act(async () => root.render(createElement(Probe, { format, changes })));

  it("mentions only the people whose names are still in the edited text", async () => {
    await render(RICH_TEXT_FORMAT, { body: "Hi @Alex Roy and @Sam Lee", mentionIds: ["alex", "sam"] });
    await act(async () => state.setText("Hi @Sam Lee"));
    await act(async () => state.saveEdit());
    expect(env.request).toHaveBeenCalledWith(path, "PATCH", {
      expectedRevision: 3,
      body: "Hi @Sam Lee",
      format: RICH_TEXT_FORMAT,
      mentionIds: ["sam"],
    });
  });

  it("sends an older server only the words", async () => {
    await render();
    await act(async () => state.setText("Hello all"));
    await act(async () => state.saveEdit());
    expect(env.request).toHaveBeenCalledWith(path, "PATCH", { expectedRevision: 3, body: "Hello all" });
  });

  it("saves the edited text with the revision that was read", async () => {
    await render(RICH_TEXT_FORMAT);
    expect(state.text).toBe("Hello **team**");
    await act(async () => state.setText("Hello all"));
    await act(async () => state.saveEdit());
    expect(env.request).toHaveBeenCalledWith(path, "PATCH", {
      expectedRevision: 3,
      body: "Hello all",
      format: RICH_TEXT_FORMAT,
      mentionIds: [],
    });
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("does not save an empty text", async () => {
    await render();
    await act(async () => state.setText("  "));
    await act(async () => state.saveEdit());
    expect(onError).toHaveBeenCalledOnce();
    expect(env.request).not.toHaveBeenCalled();
  });

  it("stays open and says why the server refused", async () => {
    env.request.mockRejectedValue(new Error("The message changed."));
    await render();
    await act(async () => state.saveEdit());
    expect(onError).toHaveBeenCalledWith("The message changed.");
    expect(onRefresh).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("formats the chosen words and puts an emoji at the end", async () => {
    await render(RICH_TEXT_FORMAT);
    await act(async () => state.setText("Hello"));
    await act(async () => state.onSelectionChange({ start: 0, end: 5 }));
    await act(async () => state.applyFormat("bold"));
    expect(state.text).toMatch(/^(\*+)Hello\1$/);
    const end = state.text.length;
    await act(async () => state.onSelectionChange({ start: end, end }));
    await act(async () => state.insertEmoji("👍"));
    expect(state.text.endsWith("👍")).toBe(true);
    expect(state.selection).toEqual({ start: state.text.length, end: state.text.length });
  });

  it("removes, saves with a reminder and takes the save back", async () => {
    await render();
    await act(async () => state.remove());
    await act(async () => state.saveWithReminder("2026-12-18T16:00:00+05:30"));
    await act(async () => state.unsave());
    expect(env.request.mock.calls).toEqual([
      [path, "PATCH", { expectedRevision: 3, removed: true }],
      [path + "/save", "POST", { saved: true, remindAt: "2026-12-18T16:00:00+05:30" }],
      [path + "/save", "POST", { saved: false }],
    ]);
  });

  it("shares the words without the signs of the format, and a link with IDs only", async () => {
    await render();
    await act(async () => state.shareText());
    expect(env.share).toHaveBeenLastCalledWith({ message: "Hello team" });
    await act(async () => state.shareLink());
    expect(env.share).toHaveBeenLastCalledWith({
      message: "https://one.test/#connect?company=c&conversation=room&message=m1",
    });
    env.share.mockRejectedValueOnce(new Error("Sharing is not possible."));
    await act(async () => state.shareText());
    expect(onError).toHaveBeenCalledWith("Sharing is not possible.");
  });
});

describe("useMessageReactions", () => {
  let state: ReturnType<typeof useMessageReactions>;
  const chat = "/companies/c/conversations/room";
  function Probe({ id }: { id: string }) {
    const reactions = useMessageReactions(chat, { id, revision: 3 });
    useLayoutEffect(() => {
      state = reactions;
    });
    return null;
  }
  const render = (id = "m1") => act(async () => root.render(createElement(Probe, { id })));
  const server = (pinned = false, revision = 5) => ({ messageId: "m1", revision, pinned, reactions: [] });

  it("shows a reaction at once and takes it back when the server refuses", async () => {
    env.request.mockResolvedValue(server());
    await render();
    const first = state.reactions![0];
    expect(first).toMatchObject({ count: 0, reacted: false });
    let refuse!: (error: Error) => void;
    env.request.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
    await act(async () => void state.react(first));
    expect(env.request).toHaveBeenLastCalledWith(`${path}/reactions`, "POST", { emoji: first.emoji, active: true });
    expect(state.reactions![0]).toMatchObject({ count: 1, reacted: true });
    expect(state.busy).toBe(true);
    await act(async () => refuse(new Error("Not allowed.")));
    expect(state.reactions![0]).toMatchObject({ count: 0, reacted: false });
    expect(state).toMatchObject({ busy: false, problem: "Not allowed.", announcement: "" });
  });

  it("pins with the revision of the server", async () => {
    env.request.mockResolvedValue(server(false, 9));
    await render();
    env.request.mockResolvedValue(server(true, 9));
    await act(async () => state.togglePin());
    expect(env.request).toHaveBeenCalledWith(`${path}/pin`, "POST", { pinned: true, expectedRevision: 9 });
    expect(state).toMatchObject({ pinned: true, announcement: "Message pinned.", problem: "" });
  });

  it("says that the numbers may be old when they cannot be read again", async () => {
    env.request.mockResolvedValueOnce(server());
    await render();
    env.request.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("Cannot reach the server."));
    await act(async () => state.react(state.reactions![0]));
    expect(state).toMatchObject({ problem: STALE_INTERACTIONS, announcement: STALE_INTERACTIONS });
  });

  it("can read again after the first read failed", async () => {
    env.request.mockRejectedValueOnce(new Error("Cannot reach the server."));
    await render();
    expect(state).toMatchObject({ reactions: null, loadError: "Cannot reach the server." });
    env.request.mockResolvedValue(server(true));
    await act(async () => state.retryLoad());
    expect(state).toMatchObject({ loadError: "", pinned: true });
  });

  it("drops a late answer of the message before", async () => {
    const answers: ((value: unknown) => void)[] = [];
    env.request.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    await render("m1");
    await render("m2");
    await act(async () => answers[1](server(false)));
    await act(async () => answers[0](server(true)));
    expect(state.pinned).toBe(false);
  });
});
