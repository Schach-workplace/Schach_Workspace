// @vitest-environment happy-dom
// U-TASK-08: only good values are sent, never twice. C-TASK-12: the sheet, the day of the company and the list.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keptForms } from "../shell/keepForm";
import { LogTimeSheet } from "./LogTimeSheet";
import { TimeEntriesSheet } from "./TimeEntriesSheet";
import { hasEntry, timeEntry } from "./timeRules";
import type { TaskWorkspace } from "./types";

const env = vi.hoisted(() => ({
  client: { generation: 1, request: vi.fn() },
  say: vi.fn(),
  openSettings: vi.fn(),
}));
vi.mock("../../client", () => ({ client: env.client }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    Linking: { openSettings: env.openSettings },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

interface Entry { id: string; userId: string; hours: number; date: string; note: string }
let saved: Entry[];
let root: Root;
let host: HTMLElement;
const onSaved = vi.fn(async () => {});
const onClose = vi.fn();
const lost = () => Object.assign(new Error("No answer"), { status: 0 });
const posts = () => env.client.request.mock.calls.filter(([, method]) => method === "POST");
const store = async (_path: string, method = "GET", body?: Omit<Entry, "id" | "userId">) => {
  if (method === "GET") return { task: { id: "t", timeEntries: [...saved] } };
  saved.push({ id: "e" + saved.length, userId: "me", ...body! });
  return { id: "t" };
};
const w = { company: "c", work: { me: { id: "me" }, company: { timezone: "Asia/Kolkata" } } } as unknown as TaskWorkspace;

const open = () =>
  act(async () =>
    root.render(<LogTimeSheet open w={w} task={{ id: "t", timeEntries: [] }} onSaved={onSaved} onClose={onClose} />),
  );
const labelled = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label)).at(-1);
const type = (label: string, words: string) =>
  act(async () => {
    const field = labelled(label) as HTMLInputElement | undefined;
    if (!field) throw new Error(`No field "${label}"`);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (label: string) =>
  act(async () => {
    const button = labelled(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // 01:30 on the 25th in India, still the 24th in London
  vi.useFakeTimers({ now: new Date("2026-12-24T20:00:00Z") });
  vi.clearAllMocks();
  keptForms.clear();
  env.client.generation = 1;
  env.client.request.mockImplementation(store);
  saved = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("the rules", () => {
  const draft = { hours: "2,5", day: "today", picked: "", note: " Fixed it " } as const;
  it("takes a comma and a point", () => {
    const body = { hours: 2.5, date: "2026-12-25", note: "Fixed it" };
    expect(timeEntry(draft, "2026-12-25")).toEqual({ body });
    expect(timeEntry({ ...draft, hours: "2.5" }, "2026-12-25")).toEqual({ body });
  });
  it.each(["", "0", "25", "-1", "two"])("refuses %s hours", (hours) => {
    expect(timeEntry({ ...draft, hours }, "2026-12-25")).toEqual({ problems: { hours: "More than 0, up to 24." } });
  });
  it("takes 24 hours, and no day that is still to come", () => {
    expect(timeEntry({ ...draft, hours: "24" }, "2026-12-25")).toHaveProperty("body");
    expect(timeEntry({ ...draft, day: "pick" }, "2026-12-25")).toHaveProperty("problems.day");
    expect(timeEntry({ ...draft, day: "pick", picked: "2026-12-26" }, "2026-12-25")).toHaveProperty("problems.day");
  });
  it("does not take an older entry with the same values for the new one", () => {
    const entry = { id: "e", userId: "me", hours: 2, date: "2026-12-25", note: "" };
    const body = { hours: 2, date: "2026-12-25", note: "" };
    expect(hasEntry({ timeEntries: [entry] }, body, "me", new Set())).toBe(true);
    expect(hasEntry({ timeEntries: [entry] }, body, "me", new Set(["e"]))).toBe(false);
    expect(hasEntry({ timeEntries: [entry] }, body, "x", new Set())).toBe(false);
  });
});

describe("the sheet", () => {
  it("saves yesterday of the company, without a note", async () => {
    await open();
    await type("Hours worked", "2,5");
    await press("Yesterday");
    await press("Save time");
    expect(posts()).toEqual([["/companies/c/tasks/t/time", "POST", { hours: 2.5, date: "2026-12-24", note: "" }]]);
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Time saved", detail: "2.5 hours yesterday." });
    expect(onSaved).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(keptForms.unsaved).toBe(false);
  });

  it("says what is wrong and sends nothing", async () => {
    await open();
    await type("Hours worked", "25");
    await press("Save time");
    expect(posts()).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    expect(labelled("Hours worked")?.getAttribute("aria-label")).toContain("More than 0, up to 24.");
  });

  it("shows the reason of the server and keeps what was typed", async () => {
    env.client.request.mockRejectedValueOnce(Object.assign(new Error("This task is archived."), { status: 422 }));
    await open();
    await type("Hours worked", "3");
    await type("Note", "Fixed the props");
    await press("Save time");
    expect(host.textContent).toContain("This task is archived.");
    expect((labelled("Hours worked") as HTMLInputElement).value).toBe("3");
    expect((labelled("Note") as HTMLTextAreaElement).value).toBe("Fixed the props");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("has the hours again after the page was closed, and sends nothing alone", async () => {
    await open();
    await type("Hours worked", "3");
    await act(async () => root.render(null));
    await open();
    expect((labelled("Hours worked") as HTMLInputElement).value).toBe("3");
    expect(env.client.request).not.toHaveBeenCalled();
  });

  it("finds the entry after a lost answer and does not send it again", async () => {
    env.client.request.mockImplementationOnce(async (...call: Parameters<typeof store>) => {
      await store(...call);
      throw lost();
    });
    await open();
    await type("Hours worked", "3");
    await press("Save time");
    expect(posts()).toHaveLength(1);
    expect(saved).toHaveLength(1);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("looks first on the second try when nobody knew", async () => {
    env.client.request
      .mockImplementationOnce(async (...call: Parameters<typeof store>) => {
        await store(...call);
        throw lost();
      })
      .mockRejectedValueOnce(lost());
    await open();
    await type("Hours worked", "3");
    await press("Save time");
    expect(host.textContent).toContain("Time not saved. Check your connection.");
    expect((labelled("Hours worked") as HTMLInputElement).value).toBe("3");
    await press("Save time");
    expect(posts()).toHaveLength(1);
    expect(saved).toHaveLength(1);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

it("lists all entries, the newest day first, with name and note", async () => {
  await act(async () =>
    root.render(
      <TimeEntriesSheet
        open
        today="2026-12-25"
        entries={[
          { id: "1", userId: "dev", hours: 1, date: "2026-12-20", note: "Looked" },
          { id: "2", userId: "gone", hours: 2.5, date: "2026-12-24", note: "" },
        ]}
        nameOf={(id) => (id === "dev" ? "Dev Kulkarni" : undefined)}
        onClose={onClose}
      />,
    ),
  );
  const rows = [...host.querySelectorAll('[data-testid="time-entry"]')].map((row) => row.getAttribute("aria-label"));
  expect(rows).toEqual(["Somebody else, 2.5 hours, 24 Dec", "Dev Kulkarni, 1 hour, 20 Dec, Looked"]);
  expect(labelled("Log time")).toBeUndefined();
});
