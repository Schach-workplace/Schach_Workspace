// U-UI-04 (M2-T13): every old and new address has a route file and a page.
//
// This file is not in src/app: Expo Router loads every .ts file there as a page,
// so a test in that folder would go into the app and break the build.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { attentionRoute } from "./attentionRoute";
import { PAGES, pageOf, plainAddress } from "./features/shell/tabs";

type Params = Record<string, string>;
type Target = { pathname: string; params: Params };

const env = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  w: {} as Record<string, unknown>,
}));
vi.mock("expo-router", () => ({
  Redirect: () => null,
  useLocalSearchParams: () => env.params,
}));
vi.mock("./Workspace", () => ({ Page: () => null, useWorkspace: () => env.w }));
vi.mock("./LastSeenSettings", () => ({ default: () => null }));

const src = import.meta.dirname;
const app = join(src, "app");

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]);
}

/** The addresses of the route files. */
const addresses = files(app)
  .map((file) => relative(app, file).replaceAll("\\", "/"))
  .filter((file) => file.endsWith(".tsx") && !/(^|\/)[_+]/.test(file))
  .map((file) => plainAddress(file.replace(/\.tsx$/, "").replace(/(^|\/)index$/, "")));

/** All addresses from before the redesign. Links and notifications in old messages use them. */
const old = [
  "/", "/login", "/home", "/work", "/chats", "/inbox", "/more", "/my-work", "/project-list",
  "/account", "/ai-chat", "/calendar", "/calls", "/chat/[id]", "/company-settings", "/expense/[id]",
  "/finance", "/finance/assistance", "/goals", "/goals/[id]", "/growth", "/intake/[id]",
  "/intelligence/[id]", "/knowledge", "/meeting/[id]", "/overview", "/people", "/people/[id]",
  "/people/departure/[id]", "/people/import", "/people/onboard", "/people/presets", "/people/reviews",
  "/planning", "/project/[id]", "/projects", "/report/[id]", "/reports", "/requests", "/task/[id]",
  "/team-requests", "/workload",
];

/** Addresses that another file answers. */
const answeredBy: Record<string, string> = { "/intelligence/history": "/intelligence/[id]" };

type Load = () => Promise<{ default: () => ReactNode }>;
/**
 * The 38 new addresses and the old place that each opens. When a task builds the
 * page of an address, its row moves to `built`.
 */
const redirects: [address: string, load: Load, place: string][] = [
  ["/account/devices", () => import("./app/account/devices"), "/account"],
  ["/account/email", () => import("./app/account/email"), "/account"],
  ["/account/password", () => import("./app/account/password"), "/account"],
  ["/account/two-step", () => import("./app/account/two-step"), "/account"],
  ["/call-setup", () => import("./app/call-setup"), "/account"],
  ["/company/activity-record", () => import("./app/company/activity-record"), "/people"],
  ["/company/chat-rules", () => import("./app/company/chat-rules"), "/people"],
  ["/company/edit", () => import("./app/company/edit"), "/company-settings"],
  ["/expense/new", () => import("./app/expense/new"), "/finance"],
  ["/expense/receipt", () => import("./app/expense/receipt"), "/expense/[id]"],
  ["/finance/budget", () => import("./app/finance/budget"), "/finance"],
  ["/finance/categories", () => import("./app/finance/categories"), "/finance"],
  ["/finance/history", () => import("./app/finance/history"), "/finance"],
  ["/finance/summary", () => import("./app/finance/summary"), "/finance"],
  ["/goals/form", () => import("./app/goals/form"), "/goals/[id]"],
  ["/knowledge/[id]", () => import("./app/knowledge/[id]"), "/knowledge"],
  ["/kpis", () => import("./app/kpis"), "/goals"],
  ["/meeting/new", () => import("./app/meeting/new"), "/calendar"],
  ["/meeting/recap", () => import("./app/meeting/recap"), "/calendar"],
  ["/meetings", () => import("./app/meetings"), "/calendar"],
  ["/milestone/[id]", () => import("./app/milestone/[id]"), "/(tabs)/project-list"],
  ["/move-dates", () => import("./app/move-dates"), "/planning"],
  ["/notification-settings", () => import("./app/notification-settings"), "/account"],
  ["/people/access/[id]", () => import("./app/people/access/[id]"), "/people/[id]"],
  ["/people/departments", () => import("./app/people/departments"), "/people"],
  ["/people/invite", () => import("./app/people/invite"), "/people"],
  ["/planning-check", () => import("./app/planning-check"), "/planning"],
  ["/project-form", () => import("./app/project-form"), "/project/[id]"],
  ["/quiet-hours", () => import("./app/quiet-hours"), "/account"],
  ["/report/questions", () => import("./app/report/questions"), "/reports"],
  ["/report/saved", () => import("./app/report/saved"), "/reports"],
  ["/search", () => import("./app/search"), "/(tabs)/work"],
  ["/task/activity", () => import("./app/task/activity"), "/task/[id]"],
  ["/task/edit", () => import("./app/task/edit"), "/task/[id]"],
  ["/task/new", () => import("./app/task/new"), "/(tabs)/work"],
  ["/task/proof", () => import("./app/task/proof"), "/task/[id]"],
  ["/task/review-list", () => import("./app/task/review-list"), "/(tabs)/work"],
];
/** New addresses that show a page of their own. */
const built = ["/last-seen"];

/** The routes here have no state of their own, so they can be called like a function. */
async function open(load: Load, params: Params): Promise<ReactElement<{ href?: Target | string }>> {
  env.params = params;
  const page = (await load()).default();
  if (!isValidElement<{ href?: Target | string }>(page)) throw new Error("The route shows nothing.");
  return page;
}
async function targetOf(load: Load, params: Params): Promise<Target> {
  const { href } = (await open(load, params)).props;
  if (!href || typeof href === "string") throw new Error("The route does not open another page with its parameters.");
  return href;
}
const loadOf = (address: string) => redirects.find(([key]) => key === address)![1];

beforeEach(() => {
  env.params = {};
  env.w = { session: { user: { id: "u" } }, restoring: false, company: "c" };
});

describe("route files and the list of pages", () => {
  it("has a file for every address of the list", () => {
    const missing = Object.keys(PAGES).filter((key) => !addresses.includes(answeredBy[key] ?? key));
    expect(missing).toEqual([]);
  });

  it("has a row in the list for every file, and one file for each address", () => {
    expect(addresses.filter((address) => !Object.hasOwn(PAGES, address))).toEqual([]);
    expect(addresses.filter((address, i) => addresses.indexOf(address) !== i)).toEqual([]);
  });

  it("keeps every old address and has the 38 new ones, and one page for developers", () => {
    const added = [...redirects.map(([address]) => address), ...built];
    expect(added).toHaveLength(38);
    expect([...addresses].sort()).toEqual([...old, ...added, "/ui-gallery"].sort());
  });

  it("has no test file among the pages", () => {
    expect(files(app).filter((file) => file.includes(".test."))).toEqual([]);
  });
});

describe("new addresses without their page yet", () => {
  it.each(redirects)("%s opens the old place and keeps every parameter", async (_address, load, place) => {
    const params = { company: "c", id: "x_1", note: "kept" };
    const target = await targetOf(load, params);
    expect(target.pathname).toBe(place);
    expect(target.params).toMatchObject(params);
    // Straight to an old page: no second jump and no circle.
    expect(old).toContain(plainAddress(place));
  });

  it("opens a list when the link has no record", async () => {
    for (const [address, place] of [
      ["/expense/receipt", "/finance"],
      ["/goals/form", "/goals"],
      ["/project-form", "/(tabs)/project-list"],
      ["/task/activity", "/(tabs)/work"],
      ["/task/edit", "/(tabs)/work"],
      ["/task/proof", "/(tabs)/work"],
    ]) {
      const target = await targetOf(loadOf(address), { company: "c" });
      expect([address, target]).toEqual([address, { pathname: place, params: { company: "c" } }]);
    }
  });

  it("opens the task form, also for a project", async () => {
    const target = await targetOf(loadOf("/task/new"), { company: "c", project: "p_1" });
    expect(target).toEqual({ pathname: "/(tabs)/work", params: { company: "c", project: "p_1", create: "1" } });
  });

  it("opens the project of a milestone and of moved dates", async () => {
    expect(await targetOf(loadOf("/milestone/[id]"), { company: "c", id: "m_1", project: "p_1" })).toEqual({
      pathname: "/project/[id]", params: { company: "c", id: "p_1", project: "p_1", milestone: "m_1" },
    });
    expect(await targetOf(loadOf("/move-dates"), { company: "c", project: "p_1" })).toEqual({
      pathname: "/project/[id]", params: { company: "c", id: "p_1", project: "p_1" },
    });
  });

  it("shows Last seen only to a person who is signed in", async () => {
    const load: Load = () => import("./app/last-seen");
    expect((await open(load, {})).props.href).toBeUndefined();
    env.w = { session: null, restoring: true };
    expect((await open(load, {})).props.href).toBeUndefined();
    env.w = { session: null, restoring: false };
    expect((await open(load, {})).props.href).toBe("/login");
  });
});

describe("links and notifications", () => {
  it("has a page for every item of the Inbox and every notification", () => {
    const items = [
      attentionRoute("c", "task", "x"),
      attentionRoute("c", "goal", "x"),
      attentionRoute("c", "expense", "x"),
      attentionRoute("c", "intake", "x"),
      attentionRoute("c", "report_export", "x"),
      attentionRoute("c", "finance_extraction", "x"),
      attentionRoute("c", "finance_duplicate", "x"),
      attentionRoute("c", "finance_reconciliation", "x", "#finance?company=c&import=i"),
      attentionRoute("c", "record", "x", "#connect?conversation=r&message=m"),
    ];
    for (const item of items) expect(old).toContain(item?.pathname);
  });

  it("has a page for every address that the code opens", () => {
    const opened = files(src)
      .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
      .flatMap((file) =>
        [...readFileSync(file, "utf8").matchAll(/(?:pathname:\s*|href=|router\.(?:push|replace)\(\s*)"(\/[^"]*)"/g)]
          .map((match) => match[1]));
    expect(opened.length).toBeGreaterThan(50);
    expect([...new Set(opened)].filter((address) => !addresses.includes(plainAddress(address)))).toEqual([]);
  });

  it("does not take a new address for the ID of a record", () => {
    for (const [address] of redirects) expect(pageOf(address).key).toBe(address);
  });
});
