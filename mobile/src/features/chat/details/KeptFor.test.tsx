// @vitest-environment happy-dom
// M7-T13.4: how long a chat is kept, with the real editor. Nothing is saved before the person has seen what
// would be deleted.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { roomRetention } from "../../../../../shared/communication/policy.cases";
import { KeptFor } from "./KeptFor";

const env = vi.hoisted(() => ({ request: vi.fn(), confirm: vi.fn() }));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../../confirmAction", () => ({ confirmAction: env.confirm }));
vi.mock("../../../ConnectUI", () => ({
  ui: {},
  Action: ({ title, disabled, busy, onPress }: any) =>
    createElement("button", { "aria-label": title, disabled: disabled || busy, onClick: onPress }, title),
}));
vi.mock("../../../GluestackUI", () => ({
  TextInput: ({ value, accessibilityLabel, onChangeText }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      onInput: (e: any) => onChangeText(e.currentTarget.value),
      onChange: () => {},
    }),
  Box: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
}));
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? createElement("section", { role: "dialog" }, children) : null,
}));

const PATH = "/companies/c1/conversations/r1/retention";
const before = roomRetention();
let root: Root;
let host: HTMLElement;
const button = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
const press = (label: string) => act(async () => button(label).click());
const saved = () => env.request.mock.calls.filter(([, method]) => method === "PATCH");

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  let clock = 1_800_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (path.endsWith("/preview"))
      return { impact: [{ label: "Messages", count: 2 }], total: 2, confirmation: "reviewed", requiresConfirmation: true };
    return method === "PATCH" ? { ...before, version: before.version + 1 } : before;
  });
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(<KeptFor company="c1" conversation="r1" />));
  await press("Change how long this chat is kept");
  await press("Edit retention");
  await act(async () => {
    const field = host.querySelector<HTMLInputElement>('[aria-label="Messages (days)"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "7");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});

it("asks the server only about the changed field, and saves nothing when the person says no", async () => {
  env.confirm.mockResolvedValueOnce(false);
  await press("Review changes");
  expect(env.request).toHaveBeenLastCalledWith(`${PATH}/preview`, "POST", { messageRetentionDays: 7 });
  expect(env.confirm).toHaveBeenCalledOnce();
  expect(saved()).toEqual([]);
});

it("saves what was reviewed, with the version that was read", async () => {
  env.confirm.mockResolvedValueOnce(true);
  await press("Review changes");
  expect(saved()).toEqual([
    [PATH, "PATCH", { messageRetentionDays: 7, expectedVersion: before.version, confirmation: "reviewed" }],
  ]);
});
