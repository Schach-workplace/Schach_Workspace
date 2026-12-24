// M7-T20.1: the form of the chat settings as plain rules: what is wrong, and what really changed.
import { parseTagText } from "../../../../../shared/communication/threads";
import type { Conversation } from "../../shell/workspaceTypes";

export type SettingsDraft = {
  title: string;
  topic: string;
  description: string;
  icon: string;
  announcement: boolean; // only owners and moderators write
  forwarding: boolean;
  forum: boolean; // every message is a topic
  tags: string; // "question, bug"
  spaceId: string; // "" is no space
  categoryId: string;
};
export type SettingsField = "title" | "tags";

export const settingsDraft = (chat: Conversation): SettingsDraft => ({
  title: chat.title,
  topic: chat.topic ?? "",
  description: chat.description ?? "",
  icon: chat.icon ?? "",
  announcement: chat.postingPolicy === "announcement",
  forwarding: chat.forwarding !== "deny",
  forum: chat.layout === "forum",
  tags: (chat.forumTags ?? []).join(", "),
  spaceId: chat.spaceId ?? "",
  categoryId: chat.categoryId ?? "",
});

export function settingsProblem(
  draft: SettingsDraft,
  chat: Conversation,
): { field: SettingsField; note: string; text: string } | null {
  if (chat.kind !== "dm" && !draft.title.trim())
    return { field: "title", note: "Name is missing", text: "Give the chat a name." };
  const { error } = draft.forum ? parseTagText(draft.tags) : { error: "" };
  return error ? { field: "tags", note: "Check the tags", text: error } : null;
}

/** Only what is different from the chat goes to the server. Empty: nothing changed. */
export function settingsChanges(draft: SettingsDraft, chat: Conversation): Record<string, unknown> {
  const old = settingsDraft(chat);
  const body: Record<string, unknown> = {};
  if (draft.title.trim() !== old.title.trim()) body.title = draft.title.trim();
  if (draft.topic.trim() !== old.topic.trim()) body.topic = draft.topic.trim();
  if (draft.description.trim() !== old.description.trim()) body.description = draft.description.trim();
  if (draft.icon !== old.icon) body.icon = draft.icon;
  if (draft.announcement !== old.announcement) body.postingPolicy = draft.announcement ? "announcement" : "open";
  if (draft.forwarding !== old.forwarding) body.forwarding = draft.forwarding ? "selected" : "deny";
  if (draft.forum !== old.forum) body.layout = draft.forum ? "forum" : "chat";
  if (draft.forum) {
    const { tags } = parseTagText(draft.tags);
    if (JSON.stringify(tags) !== JSON.stringify(chat.forumTags ?? [])) body.forumTags = tags;
  }
  if (draft.spaceId !== old.spaceId) {
    body.spaceId = draft.spaceId;
    if (draft.categoryId) body.categoryId = draft.categoryId;
  } else if (draft.categoryId !== old.categoryId) body.categoryId = draft.categoryId;
  return body;
}
