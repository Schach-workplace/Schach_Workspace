// U-SHELL-02: active tab and back target for every address.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FORM_BACK_LABEL,
  PAGES,
  TABS,
  activeTab,
  backTarget,
  pageOf,
  plainAddress,
  showsTabBar,
  tabHref,
} from "./tabs";

/** Every address of the route files, as usePathname writes it. */
function routeAddresses(directory: string, base = ""): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return routeAddresses(join(directory, entry.name), base + "/" + entry.name);
    if (!entry.name.endsWith(".tsx") || entry.name.includes(".test.") || /^[_+]/.test(entry.name)) return [];
    const name = entry.name.replace(/\.tsx$/, "");
    return [plainAddress(base + (name === "index" ? "" : "/" + name))];
  });
}
const old = routeAddresses(join(import.meta.dirname, "../../app"));
// The 55 new addresses: those of M2-T13 and those that came with the pages of chat, tasks and meetings.
const added = [
  "/chat/new", "/chat/new-group", "/chat/spaces", "/chat/space", "/chat/channel", "/chat/settings", "/chat/access", "/chat/guests",
  "/chat/automations", "/chat/automation", "/chat/export", "/task/import", "/task/templates", "/meeting/join",
  "/meeting/webinar",
  "/account/delete", "/account/devices", "/account/email", "/account/password", "/account/two-step", "/call-setup",
  "/company/activity-record", "/company/chat-rules", "/company/edit", "/company/reported", "/expense/new", "/expense/receipt",
  "/finance/budget", "/finance/categories", "/finance/history", "/finance/summary", "/goals/form",
  "/knowledge/[id]", "/kpis", "/last-seen", "/meeting/new", "/meeting/recap", "/meetings", "/milestone/[id]",
  "/move-dates", "/notification-settings", "/people/access/[id]", "/people/departments", "/people/invite",
  "/planning-check", "/project-form", "/quiet-hours", "/report/questions", "/report/saved", "/search",
  "/task/activity", "/task/edit", "/task/new", "/task/proof", "/task/review-list",
];

describe("every address", () => {
  it("has a row in the list", () => {
    expect(added).toHaveLength(55);
    expect(old.length).toBeGreaterThan(40);
    for (const address of [...old, ...added]) expect([address, Object.hasOwn(PAGES, address)]).toEqual([address, true]);
  });

  it("has one tab, and back always ends on Home", () => {
    const tabs = TABS.map((tab) => tab.id);
    for (const start of Object.keys(PAGES)) {
      expect(tabs).toContain(activeTab(start));
      let address = start;
      let steps = 0;
      for (let back = backTarget(address, { id: "x" }); back; back = backTarget(address, { id: "x" })) {
        expect(back.history).toBe(false);
        expect(pageOf(back.pathname).known).toBe(true);
        address = back.pathname.replace("[id]", back.params.id ?? "[id]");
        expect([start, ++steps < 6]).toEqual([start, true]);
      }
      expect([start, ["/", "/home", "/login"].includes(plainAddress(address))]).toEqual([start, true]);
    }
  });

  it("reads groups, parameters and IDs", () => {
    expect(plainAddress("/(tabs)/work?view=late#x")).toBe("/work");
    expect(plainAddress("/(tabs)/")).toBe("/");
    expect(pageOf("/task/t_1?company=c")).toMatchObject({ key: "/task/[id]", id: "t_1", tab: "work" });
    // A fixed address wins over the one with an ID.
    expect(pageOf("/task/new").key).toBe("/task/new");
    expect(pageOf("/people/import").key).toBe("/people/import");
    expect(pageOf("/people/access/p_1")).toMatchObject({ key: "/people/access/[id]", id: "p_1" });
  });

  it("treats an unknown address as a page above Home", () => {
    expect(pageOf("/nowhere/at/all")).toMatchObject({ known: false, tab: "home", back: "/home" });
    expect(backTarget("/constructor")?.pathname).toBe("/(tabs)/home");
  });
});

describe("tabs", () => {
  it("My tasks belongs to Tasks, Projects belongs to More", () => {
    expect(activeTab("/(tabs)/my-work")).toBe("work");
    expect(activeTab("/(tabs)/project-list")).toBe("more");
    expect(activeTab("/projects")).toBe("more");
    expect(activeTab("/project/p_1")).toBe("more");
  });

  it("follows the design for inner pages", () => {
    expect(activeTab("/calendar")).toBe("home");
    expect(activeTab("/kpis")).toBe("home");
    expect(activeTab("/goals/g_1")).toBe("home");
    expect(activeTab("/expense/e_1")).toBe("inbox");
    expect(activeTab("/meetings")).toBe("more");
    expect(activeTab("/reports")).toBe("more");
  });

  it("opens the first page of a tab", () => {
    expect(TABS.map((tab) => tab.label)).toEqual(["Home", "Tasks", "Chat", "Inbox", "More"]);
    expect(tabHref("work")).toBe("/(tabs)/work");
  });

  it("shows the bar on inner pages, not on forms, chats and calls", () => {
    for (const address of ["/task/t_1", "/calendar", "/kpis", "/search", "/people", "/expense/e_1"])
      expect([address, showsTabBar(address)]).toEqual([address, true]);
    for (const address of ["/chat/c_1", "/calls", "/ai-chat", "/login", "/task/new", "/account/password"])
      expect([address, showsTabBar(address)]).toEqual([address, false]);
    for (const [address, row] of Object.entries(PAGES)) if (row.form) expect([address, row.bar]).toEqual([address, false]);
  });
});

describe("back", () => {
  it("goes from the main pages to Home, whatever was open before", () => {
    for (const address of ["/work", "/chats", "/inbox", "/more"])
      expect(backTarget("/(tabs)" + address, { from: "/task/t_1" })).toEqual({
        history: false, pathname: "/(tabs)/home", params: {}, label: "Back to Home",
      });
  });

  it("has no arrow on Home and Sign in: Android back leaves the app", () => {
    expect(backTarget("/(tabs)/home", { from: "/work" })).toBeNull();
    expect(backTarget("/login")).toBeNull();
  });

  it("goes to the page above when there is no history", () => {
    expect(backTarget("/task/t_1")).toMatchObject({ history: false, pathname: "/(tabs)/work", label: "Back to Tasks" });
    expect(backTarget("/chat/c_1")?.label).toBe("Back to chats");
    expect(backTarget("/goals/g_1")).toMatchObject({ pathname: "/kpis", label: "Back to KPIs" });
    expect(backTarget("/project/p_1")).toMatchObject({ pathname: "/(tabs)/project-list", label: "Back to Projects" });
    expect(backTarget("/task/proof")?.label).toBe("Back to Requests to review");
    expect(backTarget("/account/password")?.label).toBe("Back to Account");
    expect(backTarget("/notification-settings")?.label).toBe("Back to My account");
  });

  it("knows the pages of chat, tasks and meetings that came later", () => {
    expect(backTarget("/meeting/join", { id: "m_1" })).toEqual({
      history: false, pathname: "/meeting/[id]", params: { id: "m_1" }, label: FORM_BACK_LABEL,
    });
    expect(backTarget("/meeting/join")).toMatchObject({ pathname: "/meetings", params: {} });
    expect(backTarget("/meeting/webinar", { id: "r_1" })).toMatchObject({ pathname: "/chat/[id]", params: { id: "r_1" } });
    expect(backTarget("/task/import")).toMatchObject({ pathname: "/(tabs)/work", label: FORM_BACK_LABEL });
    expect(backTarget("/task/templates")?.label).toBe("Back to Tasks");
    expect(backTarget("/chat/spaces")?.label).toBe("Back to chats");
    expect(backTarget("/chat/channel", { from: "/chat/spaces" })).toMatchObject({ history: true, label: FORM_BACK_LABEL });
    expect(backTarget("/chat/space")?.pathname).toBe("/chat/spaces");
    expect(backTarget("/chat/automation")?.pathname).toBe("/chat/automations");
    for (const address of ["/chat/settings", "/chat/access", "/chat/guests", "/chat/automations", "/chat/export"]) {
      // A fixed address wins over the ID of a chat
      expect(pageOf(address).key).toBe(address);
      expect(backTarget(address, { id: "r_1" })).toMatchObject({ pathname: "/chat/[id]", params: { id: "r_1" } });
      expect([address, showsTabBar(address)]).toEqual([address, false]);
    }
    expect(showsTabBar("/chat/spaces")).toBe(true);
    expect(activeTab("/meeting/webinar")).toBe("chats");
  });

  it("goes back to the page the person came from and names it", () => {
    expect(backTarget("/task/t_1", { from: "/(tabs)/home" })).toMatchObject({ history: true, label: "Back to Home" });
    expect(backTarget("/task/t_1", { from: "/project/p_1" })).toEqual({
      history: true, pathname: "/project/[id]", params: { id: "p_1" }, label: "Back to project",
    });
  });

  it("never goes back into a form, Sign in or the same page", () => {
    for (const from of ["/task/new", "/login", "/", "/task/t_1?company=c", "/nowhere"])
      expect(backTarget("/task/t_1", { from })).toMatchObject({ history: false, pathname: "/(tabs)/work" });
  });

  it("keeps the record, and opens the list when the record is not known", () => {
    expect(backTarget("/people/access/p_1")).toMatchObject({ pathname: "/people/[id]", params: { id: "p_1" } });
    expect(backTarget("/expense/receipt", { id: "e_1" })).toMatchObject({
      pathname: "/expense/[id]", params: { id: "e_1" }, label: "Back to Expense",
    });
    expect(backTarget("/expense/receipt")).toMatchObject({ pathname: "/(tabs)/inbox", params: {}, label: "Back to Inbox" });
  });

  it("says on a form that nothing is saved", () => {
    expect(backTarget("/task/new")?.label).toBe(FORM_BACK_LABEL);
    expect(backTarget("/task/edit", { from: "/task/t_1" })).toMatchObject({ history: true, label: FORM_BACK_LABEL });
  });
});
