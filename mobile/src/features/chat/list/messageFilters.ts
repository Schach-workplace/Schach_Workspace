// M7-T11.3: the filters of the search in chats. They work beside the typed codes (from:, in:, has:, on:).
import { parseSearchQuery } from "../../../../../shared/communication/search";
import { planSearch } from "../../search/searchRules";

export type MessageFilters = {
  personId: string; // who wrote it. "" is anyone
  chatId: string; // "" is all chats
  hasFile: boolean;
  day: string; // "2026-12-30", or "" for any day
};

export const noMessageFilters: MessageFilters = { personId: "", chatId: "", hasFile: false, day: "" };

export const messageFilterCount = ({ personId, chatId, hasFile, day }: MessageFilters) =>
  [personId, chatId, hasFile, day].filter(Boolean).length;

type NamedPeople = readonly { id: string; name: string }[];

/**
 * The typed words and the chosen filters as one question for searchMessagesPage.
 *
 * The chosen person goes as from:chosen with a list of only that person, because two people can have the same name.
 */
export function messageQuestion(typed: string, filters: MessageFilters, people: NamedPeople) {
  const { personId, chatId, hasFile, day } = filters;
  const text = [typed.trim(), personId && "from:chosen", hasFile && "has:file", day && `on:${day}`]
    .filter(Boolean)
    .join(" ");
  const { problems } = parseSearchQuery(text);
  return {
    text,
    people: personId ? [{ id: personId, name: "chosen" }] : people,
    roomId: chatId || undefined,
    /** Nothing is asked until this is solved. */
    hint: planSearch(typed).problem ? "" : text ? (problems[0] ?? "") : "Type a word to search in this chat.",
  };
}
