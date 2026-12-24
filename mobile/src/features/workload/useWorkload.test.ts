// @vitest-environment happy-dom
// U-WORK-02: the week is the week of the company, and a filter goes away with its person. The same cases for the old
// page stay in src/OverviewWorkload.test.tsx as long as that page is used.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkload, weekOf, workloadQuery } from "./useWorkload";

const env = vi.hoisted(() => ({ w: {} as any, read: {} as any, paths: [] as string[] }));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string) => {
    env.paths.push(path);
    return env.read;
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

const work = (more: Record<string, unknown> = {}) => ({
  readBasis: "one",
  company: { timezone: "Asia/Kolkata" },
  people: [
    { id: "u", name: "Una", active: true },
    { id: "gone", name: "Former", active: false },
  ],
  departments: [{ id: "d1", name: "Design" }],
  ...more,
});
const view = { weeks: [] };

let root: Root;
let now: ReturnType<typeof useWorkload>;
const seen = (value: ReturnType<typeof useWorkload>) => {
  now = value;
};
function Probe({ weeks }: { weeks: number }) {
  seen(useWorkload(weeks));
  return null;
}
const show = (weeks = 1) => act(async () => root.render(createElement(Probe, { weeks })));
const asked = () => Object.fromEntries(new URLSearchParams(env.paths.at(-1)!.split("?")[1]));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  // Sunday evening in UTC, already Monday 19 October in India
  vi.setSystemTime(new Date("2026-10-18T18:55:00Z"));
  env.paths = [];
  env.read = { ready: false, loading: true, retry: vi.fn() };
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    recordEpoch: 1,
    session: { user: { id: "me" } },
    work: work(),
  };
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("week", () => {
  it("starts on Monday, also from a Sunday", () => {
    expect(weekOf("2026-10-18")).toBe("2026-10-12");
    expect(weekOf("2026-10-19")).toBe("2026-10-19");
  });

  it("is the week of the company, one week at a time", async () => {
    await show();
    expect(asked()).toEqual({ from: "2026-10-19", to: "2026-10-25", ownerId: "", departmentId: "" });
    await show(2);
    expect(asked()).toMatchObject({ from: "2026-10-19", to: "2026-11-01" });
  });

  it("waits for the time zone of the company, then stays while the company data is away", async () => {
    env.w = { ...env.w, work: null };
    await show();
    env.w = { ...env.w, work: work() };
    await show();
    expect(asked().from).toBe("2026-10-19");
    env.w = { ...env.w, work: null };
    await show();
    expect(asked().from).toBe("2026-10-19");
  });

  it("keeps a week that the person chose before the time zone was there", async () => {
    env.w = { ...env.w, work: null };
    await show();
    await act(async () => now.setFrom("2026-10-26"));
    env.w = { ...env.w, work: work() };
    await show();
    expect(asked()).toMatchObject({ from: "2026-10-26", to: "2026-11-01" });
  });
});

describe("filters", () => {
  it("asks the server with the same parameters as the web page", () => {
    expect(workloadQuery({ from: "2026-10-12", to: "2026-10-18", ownerId: "u", departmentId: "" })).toBe(
      "from=2026-10-12&to=2026-10-18&ownerId=u&departmentId=",
    );
  });

  it("offers active people only, and clears", async () => {
    await show();
    expect(now.owners.map(({ id }) => id)).toEqual(["u"]);
    await act(async () => now.choose({ ownerId: "u" }));
    await act(async () => now.choose({ departmentId: "d1" }));
    expect(asked()).toMatchObject({ ownerId: "u", departmentId: "d1" });
    await act(async () => now.clearFilters());
    expect(asked()).toMatchObject({ ownerId: "", departmentId: "" });
  });

  it("go away with the person, the department and the company", async () => {
    await show();
    await act(async () => now.choose({ ownerId: "u", departmentId: "d1" }));
    env.w = { ...env.w, work: work({ people: [], departments: [] }) };
    await show();
    expect(asked()).toMatchObject({ ownerId: "", departmentId: "" });
    env.w = { ...env.w, work: work() };
    await show();
    expect(asked().ownerId).toBe("u");
    env.w = { ...env.w, company: "other" };
    await show();
    expect(asked()).toMatchObject({ ownerId: "", departmentId: "" });
  });
});

describe("numbers", () => {
  const loading = { ready: false, loading: true };
  beforeEach(async () => {
    env.read = { ready: true, loading: false, data: view };
    await show();
    expect(now.view).toBe(view);
  });

  it("stay while the same week is read again", async () => {
    env.read = loading;
    await show();
    expect(now.view).toBe(view);
  });

  it("do not stay for another week or other rights", async () => {
    env.read = loading;
    await act(async () => now.setFrom("2026-10-26"));
    expect(now.view).toBeUndefined();
    await act(async () => now.setFrom("2026-10-19"));
    env.w = { ...env.w, work: work({ readBasis: "two" }) };
    await show();
    expect(now.view).toBeUndefined();
  });

  it("do not come back after a refusal or an error", async () => {
    env.read = { ready: false, loading: false, denied: true, error: "Forbidden" };
    await show();
    expect(now).toMatchObject({ view: undefined, denied: true });
    env.read = loading;
    await show();
    expect(now.view).toBeUndefined();
  });

  it("are hidden while the access is checked", async () => {
    env.w = { ...env.w, foreground: false };
    await show();
    expect(now.view).toBeUndefined();
  });
});
