// U-ACCT-01: no page of the old menu is lost, the role rules hold and the old search words still work.
import { describe, expect, it } from "vitest";
import { moreEntries, moreSections, type MoreRights } from "./moreEntries";

const see = (rights: Partial<MoreRights> = {}) => moreEntries({ ready: true, role: "founder", companies: 2, ...rights });
const opens = (rights?: Partial<MoreRights>) => see(rights).map((entry) => entry.opens);
const find = (query: string, rights?: Partial<MoreRights>) =>
  moreSections(see(rights), query).flatMap(({ entries }) => entries.map(({ title }) => title));

/** Every address of the old menu (ModuleDirectory.tsx). */
const OLD = [
  "/(tabs)/chats", "/overview", "/(tabs)/my-work", "/(tabs)/work", "/(tabs)/project-list", "/team-requests",
  "/calendar", "/workload", "/goals", "/finance", "/reports", "/people", "/(tabs)/inbox", "/company-settings",
  "/calls", "/planning", "/knowledge", "/growth", "/requests", "/intelligence/[id]", "/account",
];

describe("the pages of More", () => {
  it("has every page of the old menu, each one time", () => {
    const all = opens();
    expect(OLD.filter((path) => !all.includes(path as (typeof all)[number]))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
    const ids = see().map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each([
    ["founder", true, true],
    ["ceo", true, true],
    ["admin", true, true],
    ["finance", true, true],
    ["head", true, true],
    ["manager", true, true],
    ["member", true, false],
    ["viewer", false, true],
    [undefined, true, false],
  ])("shows %s Finance: %s, Overview: %s, and all other pages", (role, finance, overview) => {
    const all = opens({ role });
    expect(all.includes("/finance")).toBe(finance);
    expect(all.includes("/overview")).toBe(overview);
    // Both are for managers
    expect(all.includes("/kpis")).toBe(overview);
    const reported = ["founder", "ceo", "admin"].includes(role ?? "");
    expect(all.includes("/company/reported")).toBe(reported);
    expect(all.length).toBe(opens().length - (finance ? 0 : 1) - (overview ? 0 : 2) - (reported ? 0 : 1));
  });

  it("has only settings of the person without company data, also with a known role", () => {
    expect(see({ ready: false }).map(({ title }) => title)).toEqual([
      "My account", "Notifications", "Help", "Switch company", "AI history", "Sign out",
    ]);
  });

  it("offers Switch company only with two companies or more", () => {
    expect(opens({ companies: 1 })).not.toContain("switch-company");
    expect(opens({ companies: 2 })).toContain("switch-company");
  });
});

describe("the sections and the search", () => {
  it("stands in the order of the design, with the extra pages last", () => {
    expect(moreSections(see()).map(({ title, entries }) => [title, entries.map((entry) => entry.title)])).toEqual([
      ["My work", [
        "My tasks", "Meetings", "Calendar", "Calls on this phone", "Projects", "Goals", "Team requests",
        "Requests to review", "Requests from chat",
      ]],
      ["Company", [
        "KPIs", "Reports", "Finance", "People", "Workload", "Planning", "Knowledge", "Development", "Overview",
      ]],
      ["Settings", ["My account", "Notifications", "Company settings", "Help", "Switch company", "AI history", "Sign out"]],
    ]);
  });

  it.each(["All tasks", "Chat", "Inbox", "Calls"])("finds %s, which has its place in a tab and no tile", (title) => {
    expect(find("")).not.toContain(title);
    expect(find(title)).toContain(title);
  });

  it.each([
    ["connect", "Chat"],
    ["conversations messaging", "Chat"],
    ["my work assignments", "My tasks"],
    ["department", "People"],
    ["invite employee", "People"],
    ["meeting schedule", "Calendar"],
    ["request intake", "Requests from chat"],
    ["requests to review", "Requests from chat"],
    ["requests to review", "Requests to review"],
    ["growth training", "Development"],
    ["profile password", "My account"],
    ["account", "My account"],
    ["receipt claim", "Finance"],
    ["ai assistant history", "AI history"],
    ["local assistance history", "AI history"],
    ["capacity", "Workload"],
    ["workspace", "Calendar"],
    ["organisation", "Goals"],
    ["tools", "Planning"],
    ["personal", "My account"],
  ])("still finds with the old words %s the page %s", (words, title) => {
    expect(find(words)).toContain(title);
  });

  it("needs every word, in any order, and takes no notice of capitals and spaces", () => {
    expect(find("  WORKLOAD capacity ")).toEqual(["Workload"]);
    expect(find("capacity calendar")).toEqual([]);
  });

  it("finds nothing for finance as a Viewer", () => {
    expect(find("finance", { role: "viewer" })).toEqual([]);
  });
});
