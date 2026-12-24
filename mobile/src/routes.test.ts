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
vi.mock("./features/chat/lastseen/LastSeenScreen", () => ({ LastSeenScreen: () => null }));
vi.mock("./features/movedates/MoveDatesScreen", () => ({ MoveDatesScreen: () => null }));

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
 * The new addresses without a page yet and the old place that each opens. When a task builds the
 * page of an address, its row moves to `built`.
 */
const redirects: [address: string, load: Load, place: string][] = [
  ["/project-form", () => import("./app/project-form"), "/project/[id]"],
];
/** New addresses that show a page of their own. */
const built = ["/company/activity-record", "/company/chat-rules", "/goals/form", "/meeting/join", "/meeting/new", "/meeting/recap", "/meeting/webinar", "/notification-settings", "/people/access/[id]", "/people/departments", "/people/invite", "/quiet-hours", "/report/questions", "/report/saved", "/chat/spaces", "/chat/space", "/chat/channel", "/chat/settings", "/chat/access", "/chat/guests", "/chat/automations", "/chat/automation", "/chat/export", "/task/import", "/task/templates", "/account/password", "/account/devices", "/account/email", "/account/two-step", "/meetings", "/milestone/[id]", "/move-dates", "/planning-check", "/call-setup", "/chat/new", "/company/edit", "/finance/budget", "/finance/categories", "/finance/history", "/finance/summary", "/expense/new", "/expense/receipt", "/knowledge/[id]", "/kpis", "/last-seen", "/search", "/task/activity", "/task/edit", "/task/new", "/task/proof", "/task/review-list"];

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

  it("keeps every old address and has the 52 new ones, and one page for developers", () => {
    const added = [...redirects.map(([address]) => address), ...built];
    expect(added).toHaveLength(52);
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
      ["/project-form", "/(tabs)/project-list"],
    ]) {
      const target = await targetOf(loadOf(address), { company: "c" });
      expect([address, target]).toEqual([address, { pathname: place, params: { company: "c" } }]);
    }
  });

  // The dates of tasks are moved on their own page now. Without tasks and without a project, Check the plan can choose some.
  it("opens Check the plan when a link to Move dates names no task", async () => {
    expect(await targetOf(() => import("./app/move-dates"), { company: "c" })).toEqual({
      pathname: "/planning-check", params: { company: "c" },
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
