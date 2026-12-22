// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ConnectPolicySheet } from "./ConnectPolicySheet";
import { roomRetention, retentionEffect } from "../../shared/communication/policy.cases";
import { client } from "./client";
import { confirmAction } from "./confirmAction";

vi.mock("./GluestackUI", () => ({
  TextInput: ({ value, accessibilityLabel, onChangeText }: any) =>
    <input aria-label={accessibilityLabel} value={value} onInput={e => onChangeText(e.currentTarget.value)} />,
  Box: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
}));
vi.mock("./ConnectUI", () => ({
  ui: {}, Sheet: ({ children }: any) => <div>{children}</div>,
  Action: ({ title, disabled, busy, onPress }: any) => <button disabled={disabled || busy} onClick={onPress}>{title}</button>,
}));
vi.mock("./confirmAction", () => ({ confirmAction: vi.fn() }));
vi.mock("./client", () => ({ client: { request: vi.fn(), generation: 1 } }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let host: HTMLDivElement;
const request = vi.mocked(client.request);
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.resetAllMocks();
});
async function render(element: ReactNode) {
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root!.render(element));
}
async function click(title: string) {
  await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === title)!.click());
}
async function fill(label: string, value: string) {
  const field = host.querySelector<HTMLInputElement>('[aria-label="' + label + '"]')!;
  await act(async () => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const policy = {
  ...roomRetention(), role: "founder", rooms: [], holds: [], kinds: [], removedLast30Days: [],
  can: { guests: true, retention: true, holds: true, exports: false },
  editors: { guests: "admin", retention: "ceo", holds: "founder", exports: "founder" },
  guests: { allowed: true, linkMaxMinutes: null, linkMaxUses: null },
};
const path = "/companies/co/connect/v2/policy";
const sheet = <ConnectPolicySheet company="co" onClose={vi.fn()} />;

it("hides changes and audit requests when individual rights are withheld", async () => {
  request.mockResolvedValue({ ...policy, can: {} });
  await render(sheet);
  expect(host.textContent).not.toContain("Edit retention");
  await click("Retention");
  expect(host.textContent).not.toContain("Audit exports");
  await click("Meeting guests");
  expect(host.textContent).not.toContain("Disable guests");
  await click("Meeting guests");
  await click("Retention holds");
  expect(host.textContent).not.toContain("Place hold");
});

it("confirms guest changes and includes the policy version", async () => {
  request.mockResolvedValue(policy);
  await render(sheet);
  await click("Retention");
  await click("Meeting guests");
  vi.mocked(confirmAction).mockResolvedValueOnce(true);
  await click("Disable guests");
  expect(request).toHaveBeenCalledWith(path, "PATCH", { guestsAllowed: false, expectedVersion: 2 });
});

it("requires a reason to pause deletion and a fresh preview to release", async () => {
  request.mockResolvedValueOnce(policy).mockResolvedValueOnce({}).mockResolvedValueOnce({
    ...policy, holds: [{ id: "h", scope: "room", hidden: true, title: "Private name", label: "Files", reason: "Review" }],
  }).mockResolvedValueOnce(retentionEffect()).mockResolvedValueOnce({}).mockResolvedValue(policy);
  vi.mocked(confirmAction).mockResolvedValue(true);
  await render(sheet);
  await click("Retention");
  await click("Retention holds");
  await click("Place hold");
  expect(request).toHaveBeenCalledTimes(1);
  await fill("Reason for hold", " Review ");
  await click("Place hold");
  expect(request).toHaveBeenCalledWith(path + "/holds", "POST", { kind: "", reason: "Review" });
  expect(host.textContent).not.toContain("Private name");
  await click("Release hold");
  expect(request).toHaveBeenNthCalledWith(4, path + "/holds/h/release/preview", "POST", {});
  expect(request).toHaveBeenNthCalledWith(5, path + "/holds/h/release", "POST", { confirmation: "seen" });
});
