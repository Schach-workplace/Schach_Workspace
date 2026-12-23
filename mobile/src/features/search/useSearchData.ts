// What the page Search has on the phone: the loaded data, or the saved copy until the server has answered.
import { conversationDisplayName } from "../../../../shared/communication/identity";
import { client } from "../../client";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { SearchedTask } from "./searchRules";

export interface PhonePerson { id: string; name: string; title?: string; departmentId?: string; active?: boolean }
export interface PhoneChat { id: string; name: string; kind: string }
export interface SearchData {
  /** The access is checked and the server can be asked. */
  live: boolean;
  /** Something can be shown. */
  ready: boolean;
  /** The person and the company, for lists that belong to both. */
  scope: string;
  tasks: readonly (SearchedTask & { id: string })[];
  projects: readonly { id: string; name: string }[];
  people: readonly PhonePerson[];
  departments: readonly { id: string; name: string }[];
  chats: readonly PhoneChat[];
}

export function useSearchData(): SearchData {
  const { foreground, work, company, session, conversations, saved } = useWorkspace();
  const userId = session?.user.id ?? "";
  const scope = company && userId ? JSON.stringify([client.endpoint, company, userId]) : "";
  if (foreground)
    // The data of the company before this one is no data
    return work?.company.id === company
      ? {
          live: true,
          ready: true,
          scope,
          tasks: work.tasks,
          projects: work.projects ?? [],
          people: work.people,
          departments: work.departments ?? [],
          chats: conversations.map((chat) => ({
            id: chat.id, kind: chat.kind, name: conversationDisplayName(chat, work.people),
          })),
        }
      : { ...EMPTY, scope };
  const home = saved?.home?.data;
  const people = home?.people ?? [];
  return {
    live: false,
    ready: !!saved?.tasks,
    scope,
    tasks: (saved?.tasks?.data.rows ?? []).map((task) => ({
      ...task, ownerId: task.ownerId ?? "", dueDate: task.dueDate ?? "",
    })),
    projects: home?.projects ?? [],
    people,
    departments: home?.departments ?? [],
    chats: (saved?.chats?.data.rows ?? []).map((chat) => ({
      id: chat.id, kind: chat.kind, name: conversationDisplayName(chat, people),
    })),
  };
}

const EMPTY: SearchData = {
  live: false, ready: false, scope: "", tasks: [], projects: [], people: [], departments: [], chats: [],
};
