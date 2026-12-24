// U-FIN-08: each state of reading a receipt has one simple text and one next step. And what counts as uncertain.
import { expect, it, vi } from "vitest";
import type { FinanceIntake, ReceiptJob } from "../../../../../shared/finance/assistanceIntent";
import { fileProblem, nextIntakeStep } from "./useFileIntake";
import {
  foundPatch,
  foundRows,
  intakeState,
  jobState,
  NEXT_WORDS,
  READING,
  unfinishedReceipts,
  type ReadingState,
} from "./useReceiptReader";

vi.mock("expo-router", () => ({ router: {} }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("expo-file-system", () => ({ File: class {} }));
vi.mock("../../../client", () => ({ client: {}, NativeApiError: class extends Error {} }));
vi.mock("../../../capture", () => ({}));
vi.mock("../../../Workspace", () => ({ useWorkspace: () => ({}) }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({}) }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));

const intake = (state: string, more: Partial<FinanceIntake> = {}): FinanceIntake => ({
  id: "i1", purpose: "receipt", state, version: 1, fileName: "bill.jpg", size: 10, expiresAt: "", ...more,
});
const job = (status: string, more: Partial<ReceiptJob> = {}): ReceiptJob => ({
  id: "j1", status, version: 1, sourceKind: "intake", sourceId: "i1", sourceVersion: 1, destinationDepartmentId: "d", ...more,
});
const failed = (status: string, retryable = false) => intake("scanning", { assessment: { status, retryable } });

it.each(Object.entries(READING))("%s has one short text and one next step", (_state, { title, detail, next }) => {
  expect(title).toBeTruthy();
  expect(title).not.toMatch(/[.]$/);
  expect(detail).toMatch(/[.]$/);
  expect(`${title} ${detail}`).not.toMatch(/intake|extraction|quarantine|assessment|canonical/i);
  if (next !== "wait") expect(NEXT_WORDS[next]).toBeTruthy();
});

it("says what is on with a file", () => {
  const states: [FinanceIntake, { hasFile?: boolean; agreed?: boolean }, ReadingState | null][] = [
    [intake("capture_reserved"), {}, "photo"],
    [intake("reserved"), {}, "file"],
    [intake("reserved"), { hasFile: true }, "checking"],
    [intake("uploaded"), {}, "checking"],
    [intake("scanning"), {}, "checking"],
    [failed("rejected"), {}, "rejected"],
    [failed("failed", true), {}, "notChecked"],
    [failed("failed"), {}, "stopped"],
    [failed("stale"), {}, "stopped"],
    [intake("clean"), {}, "ask"],
    [intake("clean"), { agreed: true }, "reading"],
    [intake("clean", { purpose: "statement" }), {}, null],
    [intake("expired"), {}, "gone"],
  ];
  for (const [one, now, expected] of states) expect(intakeState(one, now)).toBe(expected);
  expect(["queued", "running", "ready", "failed", "cancelled", "stale", "accepted"].map((one) => jobState(job(one)))).toEqual([
    "reading", "reading", "ready", "notRead", "notRead", "notRead", "made",
  ]);
  expect(jobState(job("ready"), false)).toBe("reading");
});

it("goes on by itself only where nobody is needed, and never reads a receipt that nobody asked for", () => {
  expect(nextIntakeStep(undefined, false, true)).toBeNull();
  expect(nextIntakeStep(intake("capture_reserved"), false, true)).toBe("photo");
  expect(nextIntakeStep(intake("capture_reserved"), false, false)).toBeNull();
  expect(nextIntakeStep(intake("reserved"), true, false)).toBe("upload");
  expect(nextIntakeStep(intake("reserved"), false, true)).toBeNull();
  expect(nextIntakeStep(intake("uploaded"), false, false)).toBe("check");
  expect(nextIntakeStep(intake("scanning"), false, false)).toBe("wait");
  expect(nextIntakeStep(failed("rejected"), false, true)).toBeNull();
  expect(nextIntakeStep(intake("clean"), false, false)).toBeNull();
  expect(nextIntakeStep(intake("clean"), false, true)).toBe("read");
  expect(nextIntakeStep(intake("clean", { purpose: "statement" }), false, true)).toBeNull();
});

it.each([
  ["Private finance intake is unavailable; manual entry remains available.", 422, "off"],
  ["Receipt extraction is unavailable. Manual entry remains available.", 422, "off"],
  ["This receipt requires manual entry.", 422, "byHand"],
  ["Private finance intake capacity reached; cancel an unused intake.", 422, "full"],
  ["Camera permission denied. Choose attachment or allow camera in system settings.", undefined, "camera"],
  ["Use a JPEG, PNG or PDF receipt.", 422, "file"],
  ["Choose a nonempty bounded file.", undefined, "file"],
  ["Network request failed", 0, "offline"],
  ["Something else", 500, "other"],
])("has simple words for: %s", (message, status, kind) => {
  const problem = fileProblem(Object.assign(new Error(message), { status }));
  expect(problem.kind).toBe(kind);
  expect(problem.text).not.toContain(message);
});

it("shows each receipt once under Not finished yet, and no finished one", () => {
  const rows = unfinishedReceipts(
    [
      intake("clean"),
      intake("clean", { id: "i2" }),
      intake("uploaded", { id: "i3", fileName: "new.jpg" }),
      intake("clean", { id: "bank", purpose: "statement" }),
    ],
    [job("ready"), job("failed", { id: "old" }), job("accepted", { id: "j2", sourceId: "i2" }), job("cancelled", { id: "j3", sourceId: "i9" })],
  );
  expect(rows.map(({ key, name, state }) => [key, name, state])).toEqual([
    ["j1", "bill.jpg", "ready"],
    ["i3", "new.jpg", "checking"],
  ]);
});

it("marks only the values that the server is not sure about, also a doubt it does not know", () => {
  const rows = foundRows({
    candidates: {
      fields: { vendor: ["A", "B"], amountText: ["12.50"], currencyText: ["USD"] },
      unresolved: ["vendor", "currencyMismatch", "somethingNew"],
    },
  });
  expect(rows.filter(({ doubts }) => doubts.length).map(({ key, doubts }) => [key, doubts])).toEqual([
    ["vendor", ["vendor"]],
    ["currencyText", ["currencyMismatch"]],
    ["somethingNew", ["somethingNew"]],
  ]);
});

it("offers Use this only for a value that fits into the form", () => {
  expect(foundPatch("vendor", " Sample Steel ")).toEqual({ vendor: "Sample Steel" });
  expect(foundPatch("amountText", "12,500.50")).toEqual({ amount: "12500.50" });
  expect(foundPatch("amountText", "about 12")).toBeNull();
  expect(foundPatch("expenseDate", "2026-12-21")).toEqual({ expenseDate: "2026-12-21" });
  expect(foundPatch("expenseDate", "21/12/2026")).toBeNull();
  expect(foundPatch("expenseDate", "2026-02-31")).toBeNull();
  expect(foundPatch("currencyText", "INR")).toBeNull();
});
