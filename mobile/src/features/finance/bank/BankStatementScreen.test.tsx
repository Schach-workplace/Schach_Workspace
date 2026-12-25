// @vitest-environment happy-dom
// C-FIN-07, the part of the bank file: wrong columns and rows with a mistake are named, nothing comes in without a tick,
// and a lost answer is sent again exactly as it was (the cases of FinanceStatementRecovery.test).
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { clearAllDrafts } from "../../../../../shared/communication/drafts";
import { blankStatementMapping } from "../../../../../shared/finance/assistanceIntent";
import { NativeApiError } from "../../../client";
import { firstRows, guessDelimiter, mappingProblems } from "./bankFile";
import { BankStatementScreen } from "./BankStatementScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  typed: false, // the page asks before it closes
  letGo: vi.fn(),
  server: {} as Record<string, (body: any, path: string) => unknown>,
  request: vi.fn(),
  choose: vi.fn(),
  say: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn() },
  owner: { state: { file: null }, subscribe: () => () => {}, select: () => {}, clear: () => {} },
}));
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("expo-crypto", () => ({
  randomUUID: () => "key",
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digest: async () => new Uint8Array([1, 171]).buffer,
}));
vi.mock("expo-file-system", () => ({
  File: class {
    bytes = async () => new Uint8Array([1]);
  },
}));
vi.mock("../../../client", () => ({
  client: {
    endpoint: "https://fixture.test", token: "t", generation: 1, request: env.request, registerCancellation: () => () => {},
  },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../../capture", () => ({
  captureOwner: () => env.owner,
  authorizeCapture: async () => ({}),
  authorizeFinanceFile: async () => {},
  financeFileIntent: () => ({}),
  chooseFinanceFile: env.choose,
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.letGo;
  },
}));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ title, strip, children }: any) => createElement("main", {}, createElement("h1", {}, title), children, strip),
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

const CSV = 'Date;Text;Amount\n21/12/2026;"Steel; plates";-12500,00\n22/12/2026;Rent;-100,00\n';
const intake = { id: "i1", purpose: "statement", state: "clean", version: 4, fileName: "bank.csv", size: 9, expiresAt: "" };
const row = (at: number, description: string, signedAmountMinor: number) => ({
  id: "", importId: "", recordOrdinal: at, bookedDate: "2026-12-21", currency: "INR", signedAmountMinor, reference: "", description,
  version: 1, reviewedCells: [],
});
const preview = () => ({
  preview: { id: "p1", revision: 2, mapping: {}, totals: { debit: "1260000", credit: "0", net: "-1260000" }, errors: [] as any[] },
  rows: [row(1, "Steel plates", -1_250_000), row(2, "Rent", -10_000)],
  rowCount: 2, hasMore: false, nextOffset: 0, nextPageCursor: "",
});
const IMPORT = "POST /finance/statement-previews/p1/import";
let root: Root;
let host: HTMLElement;
const mount = () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
};
const unmount = async () => {
  await act(async () => root.unmount());
  host.remove();
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  clearAllDrafts();
  clearAllBusinessAttempts();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, text: async () => CSV })));
  env.server = {
    "GET /finance/intakes": () => ({ items: [] }),
    "GET /finance/intakes/i1": () => intake,
    "POST /finance/statement-previews": () => ({ preview: { id: "p1" } }),
    "GET /finance/statement-previews/p1": preview,
    [IMPORT]: () => ({ id: "imp1" }),
  };
  env.request.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    const key = `${method} ${path.replace("/companies/c", "").split("?")[0]}`;
    const answer = env.server[key];
    if (!answer) throw new Error(`The test has no answer for ${key}`);
    return structuredClone(await answer(body, path));
  });
  const me = { id: "me", name: "Priya Menon", role: "finance", departmentId: "x", memberAccessEpoch: 1, managerId: "" };
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, attentionEpoch: 0, executionEpoch: 0,
    session: { user: { id: "me" } }, refresh: vi.fn(async () => {}),
    work: { company: { id: "c", timezone: "Asia/Kolkata", currency: "INR" }, me, people: [me], expenses: [] },
  };
  mount();
});
afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const show = (intakeId?: string) => settle(() => root.render(<BankStatementScreen work={env.w.work} intakeId={intakeId} />));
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
const choose = async (field: string, choice: string) => {
  await press(field);
  await press(choice);
};
const sent = (path: string) =>
  env.request.mock.calls
    .filter(([to, method]) => method === "POST" && to === "/companies/c/finance" + path)
    .map(([, , body]) => body);
const text = () => host.textContent ?? "";
async function fillColumns() {
  await choose("First row has the names", "Yes");
  await choose("Column with the date", "Column 1");
  await choose("How dates are written", "Day/month/year");
  await choose("How amounts are written", "One column");
  await choose("Column with the amount", "Column 3");
  await choose("Sign before the last two digits", "Comma");
  await choose("Sign in large amounts", "None");
  await choose("Column with the text", "Column 2");
}

it("reads the first rows with texts in quotes, and guesses the sign between the columns", () => {
  expect(guessDelimiter(CSV)).toBe("semicolon");
  expect(guessDelimiter("only one column\n1\n")).toBe("");
  expect(firstRows(CSV, "semicolon", 2)).toEqual([["Date", "Text", "Amount"], ["21/12/2026", "Steel; plates", "-12500,00"]]);
  expect(firstRows('\uFEFF"a ""b""","line\nbreak"\r\nc,d', "comma", 5)).toEqual([['a "b"', "line\nbreak"], ["c", "d"]]);
});

it("names what is missing, a column that is chosen twice and one that is not in the file", () => {
  const blank = blankStatementMapping();
  expect(mappingProblems(blank).dateColumn).toBe("Choose a column.");
  expect(mappingProblems(blank).debitColumn).toBeUndefined();
  const both = { ...blank, amountMode: "debit_credit", dateColumn: "1", debitColumn: "1", creditColumn: "9" };
  expect(mappingProblems(both, 3)).toMatchObject({
    debitColumn: "This column is chosen twice, also for: Column with the date.",
    creditColumn: "The file has only 3 columns. Choose another one.",
  });
  expect(mappingProblems({ ...blank, decimalSeparator: "dot", groupingSeparator: "dot" }).groupingSeparator).toBeTruthy();
});

it("announces exactly the chosen bank file", async () => {
  env.choose.mockResolvedValue({ uri: "file:///b.csv", name: "b.csv", mime: "text/csv", size: 9, delete: vi.fn() });
  env.server["POST /finance/intakes"] = () => ({ id: "i1" });
  await show();
  await press("Choose file");
  expect(sent("/intakes")).toEqual([{ purpose: "statement", fileName: "b.csv", size: 9, sha256: "01ab", retryKey: "key" }]);
  expect(text()).toContain("How the file looks");
});

it("brings a file in only after the columns, the totals and the tick", async () => {
  await show("i1");
  expect(text()).toContain("Steel; plates");
  await press("Check the rows");
  expect(sent("/statement-previews")).toEqual([]);
  expect(text()).toContain("Choose a column.");
  expect(env.typed).toBe(false);
  await fillColumns();
  expect(env.typed).toBe(true);
  await press("Check the rows");
  expect(sent("/statement-previews")).toEqual([
    {
      intakeId: "i1", expectedIntakeVersion: 4, retryKey: "key",
      mapping: {
        headerRow: true, delimiter: "semicolon", dateColumn: 0, dateFormat: "DD/MM/YYYY", amountMode: "signed",
        signedAmountColumn: 2, descriptionColumn: 1, decimalSeparator: "comma", groupingSeparator: "none", debitSign: "negative",
      },
    },
  ]);
  for (const words of ["Out", "₹12,600.00", "In", "Difference", "-₹12,600.00", "Rent"]) expect(text()).toContain(words);
  await press("Bring in");
  expect(sent("/statement-previews/p1/import")).toEqual([]);
  expect(text()).toContain("Tick this first, then bring the file in.");
  await press("I checked the columns and all rows");
  expect(env.letGo).not.toHaveBeenCalled();
  await press("Bring in");
  expect(sent("/statement-previews/p1/import")).toEqual([{ expectedPreviewRevision: 2, retryKey: "key" }]);
  expect(env.letGo).toHaveBeenCalledOnce();
  expect(env.router.replace).toHaveBeenCalledWith({
    pathname: "/finance/assistance", params: { company: "c", tool: "reconciliation", import: "imp1" },
  });
});

it("names the rows with a mistake and leads back to the columns", async () => {
  env.server["GET /finance/statement-previews/p1"] = () => {
    const one = preview();
    one.preview.errors = [{ row: 7, message: "The date is not valid." }];
    return one;
  };
  await show("i1");
  await fillColumns();
  await press("Check the rows");
  expect(text()).toContain("Row 7: The date is not valid.");
  expect(all("Bring in")).toHaveLength(0);
  expect(all("I checked the columns and all rows")).toHaveLength(0);
  await press("Change the columns");
  expect(text()).toContain("Which column is what");
});

it("asks why when the file was brought in before", async () => {
  env.server[IMPORT] = ({ duplicateReason }) => {
    if (!duplicateReason)
      throw new NativeApiError(422, "invalid", "This file was previously imported. Explain a deliberate duplicate import before continuing.");
    return { id: "imp2" };
  };
  await show("i1");
  await fillColumns();
  await press("Check the rows");
  await press("I checked the columns and all rows");
  await press("Bring in");
  expect(text()).toContain("This file was brought in before.");
  await press("Bring in again");
  expect(text()).toContain("Write a reason of 12 characters or more.");
  await write("Why do you bring it in again?", "The first one was undone");
  await press("Bring in again");
  expect(sent("/statement-previews/p1/import").at(-1)).toEqual({
    expectedPreviewRevision: 2, duplicateReason: "The first one was undone", retryKey: "key",
  });
  expect(env.router.replace).toHaveBeenCalled();
});

it("sends a lost answer again exactly as it was, also after the page was closed", async () => {
  const works = env.server[IMPORT];
  env.server[IMPORT] = () => {
    throw new NativeApiError(0, "network", "Network request failed");
  };
  await show("i1");
  await fillColumns();
  await press("Check the rows");
  await press("I checked the columns and all rows");
  await press("Bring in");
  expect(text()).toContain("We do not know if the file was brought in.");
  await unmount();
  mount();
  await show("i1");
  expect(text()).toContain("We do not know if the file was brought in.");
  env.server[IMPORT] = works;
  await press("Try again");
  const [first, second] = sent("/statement-previews/p1/import");
  expect(second).toEqual(first);
  expect(env.router.replace).toHaveBeenCalled();
});

it("goes through all pages of a long file", async () => {
  env.server["GET /finance/statement-previews/p1"] = (_body, path) => ({
    ...preview(),
    ...(path.endsWith("cursor=")
      ? { hasMore: true, nextPageCursor: "two" }
      : { rows: [row(101, "Last line", -500)] }),
  });
  await show("i1");
  await fillColumns();
  await press("Check the rows");
  await press("More rows");
  expect(text()).toContain("Last line");
  expect(text()).toContain("Page 2");
  expect(all("More rows")).toHaveLength(0);
  await press("Earlier rows");
  expect(text()).toContain("Steel plates");
});

it("has the tick and the next page only under the last row, and counts all rows", async () => {
  env.server["GET /finance/statement-previews/p1"] = () => ({
    ...preview(),
    rows: Array.from({ length: 45 }, (_, at) => row(at + 1, `Line ${at + 1}.`, -100)),
    rowCount: 145, hasMore: true, nextPageCursor: "two",
  });
  await show("i1");
  await fillColumns();
  await press("Check the rows");
  expect(text()).toContain("145");
  expect(text()).toContain("Line 30.");
  expect(text()).not.toContain("Line 31.");
  expect(all("I checked the columns and all rows")).toHaveLength(0);
  expect(all("More rows")).toHaveLength(0);
  await press("Show more");
  expect(text()).toContain("Line 45.");
  expect(all("I checked the columns and all rows")).toHaveLength(1);
  expect(all("More rows")).toHaveLength(1);
});

it("forgets the chosen columns when the file is refused", async () => {
  await show("i1");
  await fillColumns();
  const works = env.server["GET /finance/intakes/i1"];
  env.server["GET /finance/intakes/i1"] = () => {
    throw new NativeApiError(404, "not_found", "Not found");
  };
  env.w = { ...env.w, recordEpoch: 1 };
  await show("i1");
  expect(text()).toContain("This is not available any more.");
  env.server["GET /finance/intakes/i1"] = works;
  env.w = { ...env.w, recordEpoch: 2 };
  await show("i1");
  expect(env.typed).toBe(false);
  await press("Check the rows");
  expect(sent("/statement-previews")).toEqual([]);
  expect(text()).toContain("Choose a column.");
});

it("shows nothing of a file that is not available any more", async () => {
  env.server["GET /finance/intakes/i1"] = () => {
    throw new NativeApiError(404, "not_found", "Not found");
  };
  await show("i1");
  expect(text()).toContain("This is not available any more.");
  expect(text()).not.toContain("Steel");
  expect(all("Start again")).toHaveLength(1);
});
