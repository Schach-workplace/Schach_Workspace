// M3-T04.1: the rules of the search that need no server and no screen.
import { emptyTaskFilters, filterTaskList } from "../../../../shared/taskFilters";
import { SEARCH_LIMITS, parseSearchQuery, resolveByName } from "../../../../shared/communication/search";

/** Rows of a group before "See all", and what each "Show more" adds. */
export const FEW_ROWS = 3;
export const MORE_ROWS = 20;

/** The field stops here, like the server. */
export const clipSearch = (text: string) => text.slice(0, SEARCH_LIMITS.maxQuery);

export type SearchedTask = Parameters<typeof filterTaskList>[0][number];

/** The rule of the old task search: title, code, description and tags. Empty text finds nothing. */
export const searchTasks = <T extends SearchedTask>(tasks: readonly T[], text: string): T[] =>
  text.trim() ? filterTaskList([...tasks], { ...emptyTaskFilters, search: text }, "") : [];

export function searchProjects<T extends { name: string }>(projects: readonly T[], text: string): T[] {
  const wanted = text.trim().toLowerCase();
  return wanted ? projects.filter(({ name }) => name.toLowerCase().includes(wanted)) : [];
}

export interface SearchPlan {
  /** Ask for people and chats. A filter such as from: belongs to messages only. */
  directory: boolean;
  messages: boolean;
  /** Nothing is asked until the person changes the text. */
  problem: string;
  /** What is wrong with a filter for messages. */
  hint: string;
}

const FILTER = /(^|\s)(from|in|has|on|after|before):\S/i;

/** What to ask the server for this text. */
export function planSearch(text: string): SearchPlan {
  const { terms, problems } = parseSearchQuery(text);
  if (terms.length > SEARCH_LIMITS.maxTerms)
    return { directory: false, messages: false, problem: "Use fewer words.", hint: "" };
  const filtered = FILTER.test(text);
  return {
    // Without a word the server would send everybody
    directory: terms.length > 0 && !filtered,
    messages: problems.length === 0,
    problem: "",
    // Without words and filters the shared rule asks for words. The empty field says that already
    hint: filtered ? (problems[0] ?? "") : "",
  };
}

/** Why from:name cannot be used, or "". The app never guesses between two people. */
export function senderProblem(text: string, people: readonly { id: string; name: string }[]): string {
  const name = parseSearchQuery(text).from?.trim();
  if (!name || resolveByName(name, people, (person) => person.name)) return "";
  const fits = people.some((person) => person.name.trim().toLowerCase().startsWith(name.toLowerCase()));
  return fits ? `More than one person fits “${name}”.` : `No person fits “${name}”.`;
}
