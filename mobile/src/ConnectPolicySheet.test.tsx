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
vi.mock("expo-crypto", () => ({ randomUUID: vi.fn(() => "retry1") }));
vi.mock("expo-sharing", () => ({ isAvailableAsync: vi.fn(async () => false) }));
vi.mock("./client", () => ({ client: { requestAuditCsv: vi.fn(), request: vi.fn(), generation: 1 } }));
const unsaved = vi.hoisted(() => ({ typed: false, calls: 0 }));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    unsaved.typed = typed;
    return () => { unsaved.calls++; };
  },
}));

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
    ...policy, holds: [{ id: "h", scope: "room", hidden: true, title: "Private name", label: "Files", reason: "Private reason", placedAt: "2026-03-04T16:30:00Z" }],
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
  expect(host.textContent).not.toContain("Private reason");
  await click("Release hold");
  expect(vi.mocked(confirmAction).mock.calls.at(-1)?.[0].description).toContain("Reference h");
  expect(request).toHaveBeenNthCalledWith(4, path + "/holds/h/release/preview", "POST", {});
  expect(request).toHaveBeenNthCalledWith(5, path + "/holds/h/release", "POST", { confirmation: "seen" });
});

vi.mock("./shareDocument", () => ({ shareDocument: vi.fn() }));
async function audit(rows: object[]) {
  request.mockResolvedValueOnce({ ...policy, can: { exports: true } }).mockResolvedValue({ exports: rows });
  await render(sheet);
  await click("Retention");
  await click("Audit exports");
}
const auditPath = path + "/audit-exports";
it("validates UTC dates and preserves the key on an ambiguous audit request", async () => {
  await audit([]);
  await fill("Export purpose", " Review ");
  await fill("From (YYYY-MM-DD)", "2025-02-29");
  await click("Request audit export");
  expect(request).toHaveBeenCalledTimes(2);
  await fill("From (YYYY-MM-DD)", "2025-02-28");
  await fill("Through (YYYY-MM-DD)", "2025-03-01");
  request.mockRejectedValueOnce(Error("Connection lost"));
  await click("Request audit export");
  await click("Request audit export");
  const body = { from: "2025-02-28", to: "2025-03-01", actionPrefix: "", scope: "connect_audit", purpose: "Review", retryKey: "retry1" };
  expect(request).toHaveBeenNthCalledWith(3, auditPath, "POST", body);
  expect(request).toHaveBeenNthCalledWith(4, auditPath, "POST", body);
});

it.each([[403, true], [503, false]])("drops the audit requests on a %s of the next read, as not available: %s", async (status, refused) => {
  await audit([{ id: "a", state: "pending", purpose: "Private purpose" }]);
  expect(host.textContent).toContain("Private purpose");
  request.mockRejectedValue(Object.assign(Error("Server words"), { status }));
  await click("Reload requests");
  expect(host.textContent).not.toContain("Private purpose");
  expect(host.textContent!.includes("This is not available any more.")).toBe(refused);
});

it("knows when an audit request is typed and not sent", async () => {
  await audit([]);
  unsaved.calls = 0;
  expect(unsaved.typed).toBe(false);
  await fill("Action prefix (optional)", "room");
  await fill("Export purpose", "Review");
  expect(unsaved.typed).toBe(true);
  await click("Request audit export");
  await act(async () => { await new Promise(r => setTimeout(r, 20)); });
  expect(unsaved.calls).toBe(1);
  expect(unsaved.typed).toBe(false);
});

it("only offers authorized decisions and does not act on a cancelled confirmation", async () => {
  await audit([{ id: "a", state: "pending", canDecide: true, purpose: "Review" }]);
  expect(host.textContent).not.toContain("Cancel request");
  expect(host.textContent).not.toContain("Share CSV");
  vi.mocked(confirmAction).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await click("Reject export");
  expect(request).toHaveBeenCalledTimes(2);
  await click("Approve export");
  expect(request).toHaveBeenCalledWith(auditPath + "/a/approve", "POST", {});
});

it("does not consume a download when system sharing is unavailable", async () => {
  await audit([{ id: "a", state: "approved", canDownload: true, purpose: "Review" }]);
  vi.mocked(confirmAction).mockResolvedValue(true);
  await click("Share CSV");
  expect(client.requestAuditCsv).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Sharing is unavailable");
});
