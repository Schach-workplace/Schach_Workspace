export const mobileQuickNavigation = [
  { id: "home", label: "Home" },
  { id: "tasks", label: "Tasks" },
  { id: "projects", label: "Projects" },
  { id: "connect", label: "Connect" },
  { id: "more", label: "More" },
] as const;

export const workspaceRoleLabels: Readonly<Record<string, string>> = {
  founder: "Founder",
  ceo: "CEO",
  admin: "Company admin",
  finance: "Finance",
  head: "Department head",
  manager: "Manager",
  member: "Member",
  viewer: "Viewer",
};

export function inboxIndicator(unread: number) {
  return {
    label: unread > 0
      ? `Inbox, ${unread} unread ${unread === 1 ? "notification" : "notifications"}`
      : "Inbox",
    badge: unread > 0 ? (unread > 99 ? "99+" : unread) : undefined,
  };
}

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
