// @vitest-environment happy-dom
// M7-T13.4: how long a chat is kept, with the real form. Nothing is saved before the person has seen what
// would be deleted.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { roomRetention } from "../../../../../shared/communication/policy.cases";
import { KeptFor } from "./KeptFor";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../../ui/icons", () => {
  const Icon = () => createElement("i");
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, error, children, actions }: { open: boolean; error?: string; children: ReactNode; actions?: ReactNode }) =>
    open ? createElement("section", { role: "dialog" }, children, error, actions) : null,
}));
vi.mock("react-native", async () => vi.importActual<typeof import("react-native")>("react-native-web"));

const PATH = "/companies/c1/conversations/r1/retention";
const before = roomRetention();
let root: Root;
let host: HTMLElement;
let refused: Error | null;
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (element: HTMLElement) => act(async () => element.click());
const type = (id: string, value: string) =>
  act(async () => {
    const field = find(id) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const saved = () => env.request.mock.calls.filter(([, method]) => method === "PATCH");

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  refused = null;
  // Two taps of a person are never in the same moment
  let clock = 1_800_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (path.endsWith("/preview"))
      return { impact: [{ label: "Messages", count: 2 }], total: 2, confirmation: "reviewed", requiresConfirmation: true };
    if (method === "PATCH" && refused) throw refused;
    return method === "PATCH" ? { ...before, version: before.version + 1 } : before;
  });
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(<KeptFor company="c1" conversation="r1" />));
  await press(host.querySelector<HTMLElement>('[aria-label="Change how long this chat is kept"]')!);
  await type("kept-messages", "7");
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});

it("asks the server only about the changed field, says what is deleted, and saves nothing yet", async () => {
  expect(find("kept-save")).toBeNull();
  await press(find("kept-check")!);
  expect(env.request).toHaveBeenLastCalledWith(`${PATH}/preview`, "POST", { messageRetentionDays: 7 });
  expect(host.textContent).toContain("This permanently deletes 2 messages.");
  expect(host.textContent).toContain("Delete and save");
  expect(saved()).toEqual([]);
});

it("saves what was reviewed, with the version that was read, and closes", async () => {
  await press(find("kept-check")!);
  await press(find("kept-save")!);
  expect(saved()).toEqual([
    [PATH, "PATCH", { messageRetentionDays: 7, expectedVersion: before.version, confirmation: "reviewed" }],
  ]);
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});

it("needs a new check after another number", async () => {
  await press(find("kept-check")!);
  await type("kept-messages", "8");
  expect(find("kept-save")).toBeNull();
  expect(saved()).toEqual([]);
});

it("stays open with the reason, and needs a new check, when the server says no", async () => {
  refused = new Error("The numbers have changed.");
  await press(find("kept-check")!);
  await press(find("kept-save")!);
  expect(host.textContent).toContain("The numbers have changed.");
  expect(find("kept-save")).toBeNull();
  expect(find("kept-check")).not.toBeNull();
});

it("does not ask about a number that is too high", async () => {
  await type("kept-messages", "9999999");
  await press(find("kept-check")!);
  expect(env.request).toHaveBeenCalledTimes(1);
});
