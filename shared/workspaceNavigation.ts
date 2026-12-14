export const mobileQuickNavigation = [
  { id: "home", label: "Home" },
  { id: "tasks", label: "Tasks" },
  { id: "projects", label: "Projects" },
  { id: "inbox", label: "Inbox" },
  { id: "more", label: "More" },
] as const;

export function workspaceHomeView(role: string) {
  if (role === "finance") return "finance";
  if (role === "member") return "my-work";
  return "overview";
}

export const taskSections = [
  { value: "details", label: "Details" },
  { value: "activity", label: "Activity" },
  { value: "evidence", label: "Evidence & time" },
] as const;

export type TaskSection = (typeof taskSections)[number]["value"];
