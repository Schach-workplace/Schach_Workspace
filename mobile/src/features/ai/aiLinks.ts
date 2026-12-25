// M3-T05.1 and .2: the questions that Ask AI offers, and the pages that an answer can open.
import type { Href } from "expo-router";
import type { ReportQuestionCapabilities } from "../../reportQuestions";
import { taskStatus } from "../../taskPresentation";
import { dayLabel } from "../../ui/dayNames";

/** The server has AI switched on. undefined: it did not say so yet. */
export const aiIsOn = (found?: ReportQuestionCapabilities): boolean =>
  !!found && found.enabled !== false && !!(found.workspaceChat || found.projectChat);

/** A page that the server names in an answer. */
export interface Destination {
  view: string;
  label: string;
  projectId?: string;
  expenseId?: string;
  create?: boolean;
}

export interface DestinationLink {
  /** The words on the button. */
  label: string;
  href: Href;
  /** A page in the tab layout: go to it with router.dismissTo, or a second tab layout would open. */
  tab: boolean;
}

const PAGES: Readonly<Record<string, { path: string; name: string }>> = {
  overview: { path: "/overview", name: "Overview" },
  tasks: { path: "/(tabs)/work", name: "Tasks" },
  "my-work": { path: "/(tabs)/work", name: "Tasks" },
  projects: { path: "/projects", name: "Projects" },
  requests: { path: "/team-requests", name: "Team requests" },
  calendar: { path: "/calendar", name: "Calendar" },
  workload: { path: "/workload", name: "Workload" },
  goals: { path: "/goals", name: "Goals" },
  finance: { path: "/finance", name: "Finance" },
  reports: { path: "/reports", name: "Reports" },
  people: { path: "/people", name: "People" },
  inbox: { path: "/(tabs)/inbox", name: "Inbox" },
  connect: { path: "/(tabs)/chats", name: "Chat" },
  settings: { path: "/account", name: "My account" },
};

/** undefined: this app does not know the page, so it shows no button. */
export function destinationLink(destination: Destination, company: string): DestinationLink | undefined {
  const { view, label, projectId, expenseId, create } = destination;
  if (view === "projects" && projectId)
    return { label, tab: false, href: { pathname: "/project/[id]", params: { id: projectId, company } } };
  if (view === "finance" && expenseId)
    return { label, tab: false, href: { pathname: "/expense/[id]", params: { id: expenseId, company } } };
  if (view === "tasks" && create)
    return { label, tab: true, href: { pathname: "/(tabs)/work", params: { company, create: "1" } } };
  if (!Object.hasOwn(PAGES, view)) return undefined;
  const { path, name } = PAGES[view];
  return {
    label: "Open " + name,
    tab: path.startsWith("/(tabs)/"),
    href: { pathname: path, params: { company } } as Href,
  };
}

/**
 * The line of a source in the words of the app. The server writes "todo · Owner: Dev Kulkarni · Due: 2026-12-20"
 * (source in backend/platform/project_chat.go); the app says "To do" and "Sun 20 Dec 2026".
 */
export function sourceWords(detail = ""): string {
  const [status, ...facts] = detail.split(" · ");
  return [taskStatus(status.toLowerCase().replaceAll(" ", "_")).label, ...facts]
    .join(" · ")
    .replace(/Due: (\d{4}-\d{2}-\d{2})/, (_, day: string) => `Due: ${dayLabel(day)}`);
}

// The server answers from a fixed list of questions (backend/platform/workspace_chat.go and
// project_chat.go). Since BE-AI-01 the questions of the design are in it. aiLinks.test.ts reads the list.
const WORKLOAD_QUESTION = "Who has too much work?";
const WORK_QUESTIONS = ["What is late?", "What needs my answer?", WORKLOAD_QUESTION, "What is next today?"];
const PROJECT_QUESTIONS = ["What is late?", "Which tasks are pending?", "Who is working on this project?"];

/** The server refuses the workload to a viewer, so that question is not offered. */
export function suggestedQuestions({ role, project }: { role?: string; project: boolean }): readonly string[] {
  if (project) return PROJECT_QUESTIONS;
  return role && role !== "viewer" ? WORK_QUESTIONS : WORK_QUESTIONS.filter((words) => words !== WORKLOAD_QUESTION);
}
