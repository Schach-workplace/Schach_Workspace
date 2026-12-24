// U-CHAT-01: the rights of a chat.
import { expect, it } from "vitest";
import type { Conversation } from "../../shell/workspaceTypes";
import { conversationFlags, conversationRights, readOnlyText, type RightsInput } from "./conversationRights";

const room = (over: Partial<Conversation> = {}): Conversation => ({
  id: "chat", title: "Site", kind: "group", public: false, archived: false, version: 1, forwarding: "deny", ...over,
});
const rights = (over: Partial<Conversation> = {}, input: Partial<RightsInput> = {}) =>
  conversationRights({
    conversation: room(over),
    mine: { userId: "me", role: "member", epoch: 1 },
    companyRole: "member",
    foreground: true,
    forwarding: true,
    ...input,
  });
const line = (value: ReturnType<typeof rights>) => value.reason && readOnlyText[value.reason];
const readers = { post: false, manage: false, editDetails: false, setPostingPolicy: false };

it("lets a member write in an open chat, also when an older server sends no rights", () => {
  expect(rights()).toMatchObject({ readOnly: false, reason: null });
});

it("allows nothing while the access is checked", () => {
  expect(rights({}, { conversation: null })).toMatchObject({
    readOnly: true, reason: null, forwardable: false, canExport: false, forum: false,
  });
});

it("says why nobody can write", () => {
  expect(line(rights({ archived: true }))).toContain("archived");
  expect(line(rights({ postingBlocked: true }))).toContain("unavailable");
  expect(line(rights({ postingPolicy: "announcement", permissions: readers }))).toBe("Only owners and moderators write here");
  expect(line(rights({}, { companyRole: "viewer" }))).toBe("You have read-only access.");
  expect(line(rights({}, { mine: { userId: "me", role: "viewer", epoch: 1 } }))).toBe("You have read-only access.");
  for (const value of [
    rights({ archived: true }),
    rights({ postingBlocked: true }),
    rights({ postingPolicy: "announcement", permissions: readers }),
    rights({}, { companyRole: "viewer" }),
  ]) expect(value.readOnly).toBe(true);
});

it("names the first reason when several are true", () => {
  const all = { archived: true, postingBlocked: true, postingPolicy: "announcement" as const, permissions: readers };
  expect(rights(all, { companyRole: "viewer" }).reason).toBe("archived");
  expect(rights({ ...all, archived: false }, { companyRole: "viewer" }).reason).toBe("blocked");
  expect(rights({ ...all, archived: false, postingBlocked: false }, { companyRole: "viewer" }).reason).toBe("announcement");
});

it("keeps an announcement channel open for its owner and moderators", () => {
  expect(rights({ postingPolicy: "announcement", permissions: { ...readers, post: true } }).readOnly).toBe(false);
});

it("counts a missing right as no", () => {
  expect(Object.values(conversationFlags(undefined)).some(Boolean)).toBe(false);
  const flags = conversationFlags({ post: true, manage: false });
  expect(flags).toMatchObject({ post: true, manage: false, call: false, react: false, invite: false, setHistoryFull: false });
});

it("offers a person who has not joined only what the server allows", () => {
  const { flags } = rights({
    kind: "channel", public: true, permissions: { ...readers, join: true, leave: false, joined: false },
  });
  expect(flags).toMatchObject({ join: true, joined: false, leave: false, post: false, call: false });
});

it("forwards only out of chats whose rules allow it", () => {
  expect(rights().forwardable).toBe(false);
  expect(rights({ forwarding: "selected" }).forwardable).toBe(true);
  expect(rights({ forwarding: "selected" }, { forwarding: false }).forwardable).toBe(false);
  expect(rights({ public: true }).forwardable).toBe(true);
  expect(rights({ public: true, historyVisibility: "from_join" }).forwardable).toBe(false);
});

it("exports only for the owner, in the foreground, while writing is possible", () => {
  const owner = { userId: "me", role: "owner", epoch: 1 };
  expect(rights({ forwarding: "selected" }, { mine: owner }).canExport).toBe(true);
  expect(rights({ forwarding: "selected" }).canExport).toBe(false);
  expect(rights({}, { mine: owner }).canExport).toBe(false);
  expect(rights({ forwarding: "selected" }, { mine: owner, foreground: false }).canExport).toBe(false);
  expect(rights({ forwarding: "selected", archived: true }, { mine: owner }).canExport).toBe(false);
});

it("lets owner and moderator name everyone, and knows a forum", () => {
  for (const [role, may] of [["owner", true], ["moderator", true], ["member", false]] as const)
    expect(rights({}, { mine: { userId: "me", role, epoch: 1 } }).canMentionAll).toBe(may);
  expect(rights({ kind: "channel", layout: "forum" }).forum).toBe(true);
  expect(rights({ kind: "group", layout: "forum" }).forum).toBe(false);
});
