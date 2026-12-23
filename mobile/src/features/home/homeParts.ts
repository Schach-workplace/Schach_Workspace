// M3-T01.1: who sees what on Home (D-HOME-01), the greeting, and the data of Home: fresh, or the saved
// copy of the phone. Pure: HomeScreen gives the workspace and the time.
import { workspaceHomeView } from "../../../../shared/workspaceNavigation";
import { deadlineLocalTime } from "../../workDates";
import type { useWorkspace } from "../shell/WorkspaceProvider";
import { listTask, type ListTask } from "../tasks/taskGroups";
import { monthNumber, piecesOf, type MonthNumber, type Pieces } from "./monthNumber";

export type HomePart = "needs" | "day" | "late" | "mine" | "team";

/** The lists of Home for a role, from top to bottom. The server still decides what is in them. */
export function homeParts(role: string): readonly HomePart[] {
  if (role === "viewer") return ["day", "late", "team"];
  const view = workspaceHomeView(role);
  if (view === "finance") return ["needs", "day"];
  if (view === "my-work") return ["needs", "day", "mine"];
  return ["needs", "day", "late", "team"];
}

export type ShortcutId = "task" | "finance" | "expense" | "meeting" | "projects" | "calendar";

/** What a person may not use is not there, and the others move together. */
export function homeShortcuts(role: string): readonly ShortcutId[] {
  if (role === "viewer") return ["projects", "calendar"];
  return [role === "finance" ? "finance" : "task", "expense", "meeting", "projects"];
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

/** "Good morning, Rohan" by the clock of the company. Large text has no room for the time of day. */
export function greeting(name: string, zone: string, now: Date, large = false): string {
  const hour = Number(deadlineLocalTime(now.toISOString(), zone).slice(0, 2));
  const hello = large ? "Hello" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = firstName(name);
  return first ? `${hello}, ${first}` : hello;
}

/** The time zone of a company that has none: the one the server takes. */
export const HOME_ZONE = "Asia/Kolkata";

type Workspace = Pick<ReturnType<typeof useWorkspace>, "company" | "session" | "foreground" | "work" | "saved">;

export type HomeSource = {
  /** The access is checked, so the server can be asked. */
  live: boolean;
  zone: string;
  me: { id: string; name: string; role: string };
  people: readonly { id: string; name: string }[];
  /** null: this phone has no saved tasks. */
  tasks: readonly ListTask[] | null;
  /** The saved copy does not have all tasks, so nothing may be counted. */
  cut: boolean;
  /** Claims of other people that wait for finance. */
  claims: number | null;
};

/** Data of another company or person is never shown, also not for the moment of a switch. */
export function homeSource({ company, session, foreground, work, saved }: Workspace): HomeSource | null {
  const user = session?.user.id;
  if (!user) return null;
  if (foreground) {
    if (!work || work.company.id !== company || work.me.id !== user) return null;
    const { role, id } = work.me;
    const seesClaims = role === "finance" && work.financeScope !== "none" && work.financeScope !== "personal";
    return {
      live: true,
      zone: work.company.timezone || HOME_ZONE,
      me: { id, name: work.me.name ?? "", role },
      people: work.people ?? [],
      tasks: work.tasks,
      cut: false,
      claims: seesClaims
        ? work.expenses.filter(({ status, createdBy }) => status === "submitted" && createdBy !== id).length
        : null,
    };
  }
  const home = saved?.home?.data;
  if (!home || home.company.id !== company || home.me.id !== user) return null;
  return {
    live: false,
    zone: home.company.timezone || HOME_ZONE,
    me: { id: user, name: home.me.name, role: home.me.role ?? "" },
    people: home.people ?? [],
    tasks: saved?.tasks?.data.rows.map(listTask) ?? null,
    cut: saved?.tasks?.cut ?? false,
    claims: null,
  };
}

/** null: the phone does not have all tasks, so it cannot say a number. */
export function homeNumber(source: HomeSource, now: Date): MonthNumber | null {
  return source.tasks && !source.cut ? monthNumber(source.tasks, now, source.zone) : null;
}

/** For the last picture of the opening: the same pieces as on the Home that comes after it. */
export function homePieces(workspace: Workspace, now: Date): Pieces {
  const source = homeSource(workspace);
  return piecesOf(source && homeNumber(source, now));
}
