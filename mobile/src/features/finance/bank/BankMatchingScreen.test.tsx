// @vitest-environment happy-dom
// C-FIN-07, the part of the bank lines: one line fits exactly one paid expense, every answer needs a reason of 12
// characters, the number of open lines is right, and there is no dead button. Also the sharing of the file.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { clearAllDrafts } from "../../../../../shared/communication/drafts";
import { NativeApiError } from "../../../client";
import { BankMatchingScreen, type BankMatchingScreenProps } from "./BankMatchingScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  typed: false, // the page asks before it closes
  letGo: vi.fn(),
  server: {} as Record<string, (body: any, path: string) => unknown>,
  request: vi.fn(),
  csv: vi.fn(),
  share: vi.fn(),
  say: vi.fn(),
  router: { push: vi.fn() },
}));
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("expo-file-system", () => ({ File: class {} }));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://fixture.test", token: "t", generation: 1, request: env.request, requestStatementCsv: env.csv },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../../capture", () => ({}));
vi.mock("../../../shareDocument", () => ({ shareDocument: env.share }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.letGo;
  },
}));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ title, actions = [], strip, children }: any) =>
    createElement(
      "main", {},
      createElement("h1", {}, title),
      actions.map((one: any) => createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      children,
      strip,
    ),
}));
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

const line = (id: string, description: string, signedAmountMinor: number, more: object = {}) => ({
  row: {
    id, importId: "imp1", recordOrdinal: 1, bookedDate: "2026-12-21", currency: "INR", signedAmountMinor, reference: "",
    description, version: 5, reviewedCells: [],
  },
  suggestions: [], suggestionBasis: "b1", history: [], ...more,
});
const paid = (id: string, title: string, amountMinor: number, currency = "INR") => ({ id, title, version: 3, amountMinor, currency });
const MATCHES = "/reconciliation/matches";
let lines: any[];
let allocations: any[];
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  clearAllDrafts();
  clearAllBusinessAttempts();
  allocations = [];
  lines = [
    line("b1", "Steel plates", -1_250_000, { suggestions: [{ expenseId: "e2", expenseVersion: 3, reason: "exact_amount_date" }] }),
    line("b2", "Bank charges", -5_900),
    line("b3", "Customer paid", 900_000),
    line("b4", "Old fee", -700, { history: [{ action: "dismiss", reason: "Bank fee only", suggestionBasis: "b1" }] }),
    line("b5", "New hint", -800, { history: [{ action: "dismiss", reason: "Not known yet", suggestionBasis: "before" }] }),
  ];
  env.server = {
    "GET /statement-imports": () => ({
      items: [{
        id: "imp1", rowCount: 5, version: 1, createdAt: "2026-12-22T06:00:00Z",
        totals: { debit: "1257400", credit: "900000", net: "-357400" },
      }],
    }),
    "GET /reconciliation": () => ({
      items: lines, allocations, cursor: "", hasMore: false, method: "exact",
      unallocatedExpenses: [
        paid("e1", "Other plates", 1_250_000), paid("e2", "Steel plates order", 1_250_000), paid("e3", "Too small", 1_249_999),
        paid("e4", "In dollars", 1_250_000, "USD"),
      ],
    }),
    [`POST ${MATCHES}`]: () => ({ id: "m1" }),
    "POST /reconciliation/rows/b1/dismiss": () => ({ ok: true }),
    [`POST ${MATCHES}/m1/unmatch`]: () => ({ ok: true }),
    "GET /reconciliation/rows/b1/history": () => ({
      items: [
        { id: "h2", action: "unmatch", reason: "Wrong expense chosen", actorId: "me", createdAt: "2026-12-23T06:00:00Z" },
        { id: "h1", action: "match", reason: "Same amount and day", actorId: "me", createdAt: "2026-12-22T06:00:00Z" },
      ],
      allocations: [], cursor: "", hasMore: false,
    }),
  };
  env.request.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    const key = `${method} ${path.replace("/companies/c/finance", "").split("?")[0]}`;
    const answer = env.server[key];
    if (!answer) throw new Error(`The test has no answer for ${key}`);
    return structuredClone(await answer(body, path));
  });
  env.csv.mockResolvedValue(new Uint8Array([1]));
  env.share.mockResolvedValue(undefined);
  const me = { id: "me", name: "Priya Menon", role: "finance", departmentId: "x", memberAccessEpoch: 1, managerId: "" };
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, attentionEpoch: 0, executionEpoch: 0,
    session: { user: { id: "me" } }, refresh: vi.fn(async () => {}),
    work: {
      company: { id: "c", timezone: "Asia/Kolkata", currency: "INR" }, me, people: [me], expenses: [{ id: "e2", title: "Steel plates order" }],
    },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const show = (props: Partial<BankMatchingScreenProps> = {}) =>
  settle(() => root.render(<BankMatchingScreen work={env.w.work} {...props} />));
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    const button = all(label).filter((one) => one.closest('[role="dialog"]')).at(-1) ?? all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const write = (label: string, words: string) =>
  settle(() => {
    const field = all(label).at(-1) as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const sent = (path: string) =>
  env.request.mock.calls
    .filter(([to, method]) => method === "POST" && to === "/companies/c/finance" + path)
    .map(([, , body]) => body);
const text = () => host.textContent ?? "";
const count = () => host.querySelector('[data-testid="bank-count"]')?.textContent;

it("counts the open lines without the ones that were set aside", async () => {
  await show();
  expect(count()).toBe("4 open lines");
  expect(all("Old fee")).toHaveLength(0);
  expect(all("New hint")).toHaveLength(1); // the suggestion changed after it was set aside
  await press("Set aside");
  expect(count()).toBe("1 line set aside");
  expect(all("Old fee")).toHaveLength(1);
});

it("offers only paid expenses with exactly this amount and currency, the suggested one first", async () => {
  await show();
  await press("Steel plates");
  const choices = [...host.querySelectorAll('[role="radio"]')].map((one) => one.getAttribute("aria-label") ?? "");
  expect(choices).toHaveLength(2);
  expect(choices[0]).toContain("Steel plates order");
  expect(choices[0]).toContain("Suggested: same amount and date");
  expect(choices[1]).toContain("Other plates");
});

it("matches one expense with a reason of 12 characters", async () => {
  await show();
  await press("Steel plates");
  await press("Match");
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "missing", title: "Choose an expense first" }));
  await press("Steel plates order");
  await press("Match");
  await write("Why do they belong together?", "too short");
  await press("Match");
  expect(sent(MATCHES)).toEqual([]);
  await write("Why do they belong together?", "Same amount and day");
  await press("Match");
  expect(sent(MATCHES)).toEqual([
    { rowId: "b1", expectedRowVersion: 5, expenseId: "e2", expectedExpenseVersion: 3, reason: "Same amount and day", retryKey: "key" },
  ]);
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Bank line matched" }));
  expect(count()).toBe("4 open lines"); // back on the list
});

it("has no Match button where nothing can be matched, and says why", async () => {
  await show();
  await press("Bank charges");
  expect(all("Match")).toHaveLength(0);
  expect(all("No match")).toHaveLength(1);
  expect(text()).toContain("No paid expense has exactly this amount.");
});

it.each([
  ["b3", "This is money that came in.", 1],
  ["b4", "No paid expense has exactly this amount.", 0], // set aside already
])("shows no dead button for the line %s", async (rowId, words, noMatch) => {
  await show({ rowId });
  expect(text()).toContain(words);
  expect(all("Match")).toHaveLength(0);
  expect(all("No match")).toHaveLength(noMatch);
});

it("sets a line aside with a reason", async () => {
  await show();
  await press("Steel plates");
  await press("No match");
  await press("Set aside");
  expect(text()).toContain("Write a reason of 12 characters or more.");
  expect(env.typed).toBe(false);
  await write("Why does no expense belong to it?", "Paid by the owner");
  expect(env.typed).toBe(true);
  expect(env.letGo).not.toHaveBeenCalled();
  await press("Set aside");
  expect(sent("/reconciliation/rows/b1/dismiss")).toEqual([
    { expectedRowVersion: 5, suggestionBasis: "b1", reason: "Paid by the owner", retryKey: "key" },
  ]);
  expect(env.letGo).toHaveBeenCalledOnce();
});

it("opens the line of a link, undoes its match and shows the history", async () => {
  allocations = [{ id: "m1", rowId: "b1", expenseId: "e2", active: true, version: 2, reason: "Same amount and day", amountMinor: 1_250_000 }];
  await show({ rowId: "b1" });
  expect(text()).toContain("Why: Same amount and day");
  await press("History");
  expect(text()).toContain("Match undone");
  expect(text()).toContain("Wrong expense chosen");
  await press("Undo match");
  await press("Undo match");
  expect(sent(`${MATCHES}/m1/unmatch`)).toEqual([]);
  await write("Why do you undo it?", "The wrong expense");
  await press("Undo match");
  expect(sent(`${MATCHES}/m1/unmatch`)).toEqual([{ expectedVersion: 2, reason: "The wrong expense", retryKey: "key" }]);
});

it("keeps the words when somebody else was faster, and sends a lost answer again as it was", async () => {
  await show();
  await press("Bank charges");
  env.server["POST /reconciliation/rows/b2/dismiss"] = () => {
    throw new NativeApiError(409, "version_conflict", "Changed");
  };
  await press("No match");
  await write("Why does no expense belong to it?", "Only a bank fee");
  await press("Set aside");
  expect(text()).toContain("Somebody changed this meanwhile.");
  expect((all("Why does no expense belong to it?").at(-1) as HTMLTextAreaElement).value).toBe("Only a bank fee");
  env.server["POST /reconciliation/rows/b2/dismiss"] = () => {
    throw new NativeApiError(0, "network", "Network request failed");
  };
  await press("Set aside");
  await press("Go back");
  expect(text()).toContain("We do not know if your answer was saved.");
  await press("Try again");
  const all3 = sent("/reconciliation/rows/b2/dismiss");
  expect(all3).toHaveLength(3);
  expect(all3[2]).toEqual(all3[1]);
});

it("shares the file only after the tick, and never after the access changed", async () => {
  await show({ importId: "imp1" });
  await press("Share this bank file");
  await press("Share");
  expect(env.csv).not.toHaveBeenCalled();
  expect(text()).toContain("Tick that you checked who gets the file.");
  await press("I checked the file and who gets it");
  await press("Share");
  expect(env.csv).toHaveBeenCalledWith("c", "imp1");
  expect(env.share).toHaveBeenCalledTimes(1);

  let goOn = () => {};
  env.csv.mockImplementation(() => new Promise((resolve) => { goOn = () => resolve(new Uint8Array([1])); }));
  await press("Share this bank file");
  await press("I checked the file and who gets it");
  await press("Share");
  env.w = { ...env.w, policyEpoch: 2 };
  await show({ importId: "imp1" });
  await settle(() => goOn());
  expect(env.share).toHaveBeenCalledTimes(1);
});

it("shows nothing of an open line when the bank lines are refused", async () => {
  await show();
  await press("Steel plates");
  expect(text()).toContain("₹12,500.00");
  env.server["GET /reconciliation"] = () => {
    throw new NativeApiError(404, "not_found", "Not found");
  };
  env.w = { ...env.w, recordEpoch: 1 };
  await show();
  expect(text()).toContain("This is not available any more.");
  expect(text()).not.toContain("Steel plates");
  expect(text()).not.toContain("12,500.00");
});

it("says what to do without a bank file, and shows nothing without the right", async () => {
  env.server["GET /statement-imports"] = () => ({ items: [] });
  lines = [];
  await show();
  expect(text()).toContain("No bank file yet");
  await press("Bring in a bank file");
  expect(env.router.push).toHaveBeenCalledWith({ pathname: "/finance/assistance", params: { company: "c", tool: "statement" } });
  env.server["GET /reconciliation"] = () => {
    throw new NativeApiError(403, "forbidden", "No");
  };
  env.w = { ...env.w, recordEpoch: 1 };
  await show();
  expect(text()).toContain("This is not available any more.");
});
