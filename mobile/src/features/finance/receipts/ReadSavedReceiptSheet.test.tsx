// @vitest-environment happy-dom
// A receipt of an expense, read by the server: the exact request, the safety check before it, and what each refusal
// does. Has the cases of FinanceReceiptReview and ExpenseReceiptAssistance from before the redesign.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { clearAllDrafts } from "../../../../../shared/communication/drafts";
import type { NativeExpense } from "../../shell/workspaceTypes";
import { ReadSavedReceiptSheet } from "./ReadSavedReceiptSheet";
import { ASK_AGAIN, SLOW_AFTER } from "./useFileIntake";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), say: vi.fn(), keys: 0 }));
vi.mock("expo-router", () => ({ router: {} }));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key${++env.keys}` }));
vi.mock("expo-file-system", () => ({ File: class {} }));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://fixture.test", token: "t", generation: 1, request: env.request },
  NativeApiError: class extends Error {},
}));
vi.mock("../../../capture", () => ({}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../../ui/icons", () => {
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
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true, announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const READ = "/companies/c/finance/receipt-extractions";
const CHECK = "/companies/c/expense-receipts/r1/assessment";
const refusal = (status: number, message: string) => Object.assign(new Error(message), { status });
const notChecked = () => refusal(422, "Request a clean receipt assessment before extraction.");
const receipt = (id: string) => ({ id, fileName: `${id}.jpg`, mimeType: "image/jpeg" });

let answers: Record<string, () => unknown>;
let expense: any;
let root: Root;
let host: HTMLElement;
const onReading = vi.fn();
const onOld = vi.fn();
const onClose = vi.fn();
const settle = (step: () => void = () => {}, time = 500) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(time);
  });
const show = () =>
  settle(() =>
    root.render(
      <ReadSavedReceiptSheet open expense={expense as NativeExpense} onReading={onReading} onOld={onOld} onClose={onClose} />,
    ),
  );
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    const button = all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const sent = (path: string) => env.request.mock.calls.filter(([to]) => to === path).map(([, , body]) => body);
const signIn = (role: string, id = "me") => {
  const me = { id, name: "Ananya Nair", role, departmentId: "d", memberAccessEpoch: 1, managerId: "" };
  env.w = { ...env.w, session: { user: { id } }, work: { ...env.w.work, me } };
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  env.keys = 0;
  answers = { [READ]: () => ({ id: "j1" }), [CHECK]: () => ({ id: "a1" }) };
  env.request.mockImplementation(async (path: string) => answers[path]());
  expense = {
    id: "e", title: "Safety training", status: "draft", version: 3, createdBy: "me", departmentId: "d", receipts: [receipt("r1")],
  };
  env.w = {
    company: "c", foreground: true, policyEpoch: 1,
    work: { departments: [{ id: "d", name: "Manufacturing" }, { id: "s", name: "Sales" }] },
  };
  signIn("manager");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("reads into the own draft, only after the person asks for it", async () => {
  await show();
  expect(env.request).not.toHaveBeenCalled();
  await press("Read this receipt");
  expect(sent(READ)).toEqual([
    {
      source: { kind: "expense_receipt", id: "r1", expectedVersion: 3 }, destinationDepartmentId: "d", optIn: true,
      targetExpenseId: "e", expectedTargetVersion: 3, retryKey: "key1",
    },
  ]);
  expect(onReading).toHaveBeenCalledWith("j1");
});

it.each([
  ["an expense that was sent", () => { expense.status = "submitted"; }],
  ["an expense of somebody else", () => { expense.createdBy = "other"; }],
])("makes a new draft from %s", async (_name, change) => {
  change();
  signIn("finance");
  await show();
  expect(host.textContent).toContain("The values go into a new draft of this department.");
  await press("Read this receipt");
  expect(sent(READ)[0]).toEqual({
    source: { kind: "expense_receipt", id: "r1", expectedVersion: 3 }, destinationDepartmentId: "d", optIn: true, retryKey: "key1",
  });
});

it("makes a new draft for another department than the one of the draft", async () => {
  signIn("finance");
  await show();
  await press("Department");
  await press("Sales");
  await press("Read this receipt");
  expect(sent(READ)[0]).toEqual({
    source: { kind: "expense_receipt", id: "r1", expectedVersion: 3 }, destinationDepartmentId: "s", optIn: true, retryKey: "key1",
  });
});

it("asks for the safety check once, and reads as soon as it is done", async () => {
  answers[READ] = () => {
    throw notChecked();
  };
  await show();
  await press("Read this receipt");
  expect(sent(CHECK)).toEqual([{ expectedExpenseVersion: 3, retryKey: "key2" }]);
  expect(host.textContent).toContain("Checking the file");
  await settle(() => {}, ASK_AGAIN);
  expect(sent(READ)).toHaveLength(2);
  expect(sent(CHECK)).toHaveLength(1);
  answers[READ] = () => ({ id: "j1" });
  await settle(() => {}, ASK_AGAIN);
  expect(onReading).toHaveBeenCalledOnce();
  await settle(() => {}, ASK_AGAIN * 3);
  expect(sent(READ)).toHaveLength(3);
});

it("stops asking after a while and says so", async () => {
  answers[READ] = () => {
    throw notChecked();
  };
  await show();
  await press("Read this receipt");
  for (let round = 0; round <= SLOW_AFTER; round++) await settle(() => {}, ASK_AGAIN + 100);
  expect(host.textContent).toContain("The safety check is not finished.");
  const asked = sent(READ).length;
  await settle(() => {}, ASK_AGAIN * 3);
  expect(sent(READ)).toHaveLength(asked);
  expect(all("Try again")).toHaveLength(1);
});

it.each([
  ["Receipt extraction is unavailable; manual entry remains available.", "This is not switched on. Fill the form by hand."],
  ["This receipt requires manual entry.", "We cannot read this kind of file."],
])("has no second try after: %s", async (said, words) => {
  answers[READ] = () => {
    throw refusal(422, said);
  };
  await show();
  await press("Read this receipt");
  expect(host.textContent).toContain(words);
  expect([...all("Read this receipt"), ...all("Try again")]).toEqual([]);
  expect(onReading).not.toHaveBeenCalled();
});

it("sends the same thing again when no answer came", async () => {
  signIn("finance");
  answers[READ] = () => {
    throw refusal(0, "Network request failed");
  };
  await show();
  await press("Read this receipt");
  expect(host.textContent).toContain("No answer from the server. Try again is safe.");
  answers[READ] = () => ({ id: "j1" });
  await press("Try again");
  const [first, second] = sent(READ);
  expect(second).toEqual(first);
  expect(onReading).toHaveBeenCalledWith("j1");
});

it("reads the expense again when somebody changed it", async () => {
  answers[READ] = () => {
    throw refusal(409, "Expense changed.");
  };
  await show();
  await press("Read this receipt");
  expect(env.say).toHaveBeenCalledWith({ kind: "info", title: "Someone changed this expense", detail: "Look at it again." });
  expect(onOld).toHaveBeenCalledOnce();
});

it.each([401, 403, 404])("offers nothing more after %i, and reads the expense again", async (status) => {
  answers[READ] = () => {
    throw refusal(status, "Not found");
  };
  await show();
  await press("Read this receipt");
  expect(host.textContent).toContain("You cannot read this receipt now.");
  expect([...all("Read this receipt"), ...all("Try again")]).toEqual([]);
  expect(onOld).toHaveBeenCalledOnce();
});

it("reads the receipt that was chosen", async () => {
  expense.receipts = [receipt("r1"), receipt("r2")];
  await show();
  await press("Receipt 2 of 2");
  await press("Read this receipt");
  expect(sent(READ)[0].source.id).toBe("r2");
});
