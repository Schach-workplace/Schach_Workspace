// @vitest-environment happy-dom
// C-FIN-06 and U-FIN-08: from the photo to the draft. Only an uncertain value has a tick, and without it no draft is made.
// Also the cases of FinanceAssistanceScreen.test, FinanceIntakeOutcome.test and FinanceRefusedRecord.test for receipts.
import { act, createElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { clearAllDrafts } from "../../../../../shared/communication/drafts";
import { NativeApiError } from "../../../client";
import { FinanceHelperScreen, type FinanceHelperScreenProps } from "./FinanceHelperScreen";

const env = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const owner = {
    state: { file: null as any },
    subscribe: (one: () => void) => {
      listeners.add(one);
      return () => listeners.delete(one);
    },
    select: (file: any) => {
      owner.state = { file };
      listeners.forEach((one) => one());
    },
    clear: () => {
      if (!owner.state.file) return;
      owner.state.file.delete();
      owner.state = { file: null };
      listeners.forEach((one) => one());
    },
  };
  return {
    w: {} as any,
    typed: false, // the page asks before it closes
    letGo: vi.fn(),
    owner,
    server: {} as Record<string, (body?: any) => unknown>,
    request: vi.fn(),
    stage: vi.fn(),
    camera: vi.fn(),
    choose: vi.fn(),
    authorize: vi.fn(),
    say: vi.fn(),
    router: { push: vi.fn(), replace: vi.fn(), dismissTo: vi.fn() },
  };
});
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("expo-image", () => ({ Image: ({ source }: any) => createElement("img", { src: source?.uri }) }));
vi.mock("expo-crypto", () => ({
  randomUUID: () => "key",
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digest: async () => new Uint8Array([1, 171]).buffer,
}));
vi.mock("expo-file-system", () => ({
  File: class {
    constructor(public uri: string) {}
    bytes = async () => new Uint8Array([1]);
  },
}));
vi.mock("../../../client", () => ({
  client: {
    endpoint: "https://fixture.test", token: "t", generation: 1, request: env.request, stageFinanceFile: env.stage,
    registerCancellation: () => () => {},
  },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../../capture", () => ({
  captureOwner: () => env.owner,
  authorizeCapture: async () => env.server["GET /finance/intakes/i1"]?.() ?? {},
  authorizeFinanceFile: env.authorize,
  financeFileIntent: () => ({}),
  chooseFinanceFile: env.choose,
  chooseCapture: env.choose,
  captureImage: env.camera,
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
vi.mock("../bank/BankMatchingScreen", () => ({ BankMatchingScreen: () => createElement("p", {}, "Bank lines") }));
vi.mock("../bank/BankStatementScreen", () => ({ BankStatementScreen: () => createElement("p", {}, "Bank file page") }));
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

const OFF = "Private finance intake is unavailable; manual entry remains available.";
const photo = () => ({ uri: "file:///p.jpg", name: "p.jpg", mime: "image/jpeg", size: 9, delete: vi.fn() });
const job = { id: "j1", status: "ready", version: 2, sourceKind: "intake", sourceId: "i1", sourceVersion: 4, destinationDepartmentId: "d" };
const result = {
  id: "r1", revision: 7, engine: "x", engineVersion: "1", language: "en",
  candidates: {
    fields: {
      vendor: ["Sample Steel"], amountText: ["12500.50"], expenseDate: ["2026-12-21"], currencyText: ["INR"], invoiceNumber: ["A-1"],
    },
    unresolved: ["title"],
  },
};
let intake: any;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  clearAllDrafts();
  clearAllBusinessAttempts();
  env.owner.state = { file: null };
  env.authorize.mockResolvedValue(undefined);
  env.stage.mockResolvedValue(undefined);
  intake = {
    id: "i1", purpose: "receipt", state: "clean", version: 4, fileName: "bill.jpg", size: 9, expiresAt: "",
    destinationDepartmentId: "d",
  };
  env.server = {
    "GET /finance/intakes": () => ({ items: [] }),
    "GET /finance/receipt-extractions": () => ({ items: [] }),
    "GET /finance/intakes/i1": () => intake,
    "GET /finance/receipt-extractions/j1": () => ({ job, result }),
    "POST /finance/receipt-extractions/j1/accept-preview": () => ({ audienceUserIds: ["me", "fin"], evidenceNotice: "" }),
    "POST /finance/receipt-extractions/j1/accept": () => ({ id: "e9" }),
  };
  env.request.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    const key = `${method} ${path.replace("/companies/c", "").split("?")[0]}`;
    const answer = env.server[key];
    if (!answer) throw new Error(`The test has no answer for ${key}`);
    return structuredClone(await answer(body));
  });
  const me = { id: "me", name: "Ananya Nair", role: "manager", departmentId: "d", memberAccessEpoch: 1, managerId: "" };
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, attentionEpoch: 0, executionEpoch: 0,
    session: { user: { id: "me" } }, refresh: vi.fn(async () => {}),
    work: {
      company: { id: "c", timezone: "Asia/Kolkata", currency: "INR" }, me, financeScope: "personal",
      people: [me, { id: "fin", name: "Priya Menon" }], departments: [{ id: "d", name: "Manufacturing" }],
      expenseCategories: [{ id: "cat", name: "Material", active: true }], expenses: [], tasks: [], projects: [],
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

const settle = (step: () => void = () => {}, time = 500) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(time);
  });
const show = (props: FinanceHelperScreenProps = {}) => settle(() => root.render(<FinanceHelperScreen {...props} />));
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
    const field = all(label).at(-1) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const sent = (path: string) =>
  env.request.mock.calls.filter(([to, method]) => method === "POST" && to === "/companies/c" + path).map(([, , body]) => body);
const text = () => host.textContent ?? "";

it("takes a photo, says what happens in one line, and opens the found values", async () => {
  const file = photo();
  intake = { ...intake, state: "capture_reserved", version: 1, fileName: "" };
  env.server["POST /finance/intakes"] = () => ({ id: "i1" });
  env.camera.mockImplementation(async () => {
    env.owner.select(file);
    return file;
  });
  env.server["POST /finance/intakes/i1/bind-content"] = () => {
    intake = { ...intake, state: "reserved", version: 2 };
    return { ok: true };
  };
  env.stage.mockImplementation(async () => {
    intake = { ...intake, state: "uploaded", version: 3 };
  });
  env.server["POST /finance/intakes/i1/finalize"] = () => {
    intake = { ...intake, state: "scanning", version: 4 };
    return { ok: true };
  };
  env.server["POST /finance/receipt-extractions"] = () => ({ id: "j1" });
  await show();
  await press("Take photo");
  // Photo, upload and check start one after the other, each with a timer of its own after a new drawing.
  // Together it stays under ASK_AGAIN, so the page has not asked again yet
  for (let step = 0; step < 4; step++) await settle();
  expect(sent("/finance/intakes")).toEqual([
    { capture: true, purpose: "receipt", destinationDepartmentId: "d", retryKey: "key" },
  ]);
  expect(sent("/finance/intakes/i1/bind-content")).toEqual([
    { expectedVersion: 1, fileName: "p.jpg", size: 9, sha256: "01ab", retryKey: "key" },
  ]);
  expect(file.delete).toHaveBeenCalled(); // the server has it, so the phone does not
  expect(text()).toContain("Checking the file");
  intake = { ...intake, state: "clean", version: 5 };
  await settle(() => {}, 4000);
  for (let step = 0; step < 3; step++) await settle(); // the reading, and its answer
  expect(sent("/finance/receipt-extractions")).toEqual([
    { source: { kind: "intake", id: "i1", expectedVersion: 5 }, destinationDepartmentId: "d", optIn: true, retryKey: "key" },
  ]);
  expect(text()).toContain("Found on the receipt");
});

it("takes the place for the photo away again when no photo was taken", async () => {
  intake = { ...intake, state: "capture_reserved", version: 1 };
  env.server["POST /finance/intakes"] = () => ({ id: "i1" });
  env.server["POST /finance/intakes/i1/cancel"] = () => ({ ok: true });
  env.camera.mockResolvedValue(null);
  await show();
  await press("Take photo");
  await settle();
  expect(sent("/finance/intakes/i1/cancel")).toEqual([{ expectedVersion: 1, retryKey: "key" }]);
  expect(all("Choose file")).toHaveLength(1);
});

it("announces exactly the chosen file", async () => {
  env.choose.mockResolvedValue(photo());
  env.server["POST /finance/intakes"] = () => ({ id: "i1" });
  await show();
  await press("Choose file");
  expect(sent("/finance/intakes")).toEqual([
    { purpose: "receipt", fileName: "p.jpg", size: 9, sha256: "01ab", destinationDepartmentId: "d", retryKey: "key" },
  ]);
});

it("deletes the chosen file and announces nothing when the access changes meanwhile", async () => {
  const file = photo();
  let goOn = () => {};
  env.choose.mockResolvedValue(file);
  env.authorize.mockImplementation(() => new Promise<void>((resolve) => { goOn = resolve; }));
  await show();
  await press("Choose file");
  env.w = { ...env.w, policyEpoch: 2 };
  await show();
  await settle(() => goOn());
  expect(file.delete).toHaveBeenCalled();
  expect(sent("/finance/intakes")).toEqual([]);
});

it("deletes the chosen file and announces nothing when the server says no to this person", async () => {
  const file = photo();
  env.choose.mockResolvedValue(file);
  env.authorize.mockRejectedValue(new NativeApiError(403, "forbidden", "No"));
  await show();
  await press("Choose file");
  expect(file.delete).toHaveBeenCalled();
  expect(sent("/finance/intakes")).toEqual([]);
});

it("keeps the chosen file when the window of the phone puts the app in the background", async () => {
  const file = photo();
  intake = { ...intake, state: "reserved", version: 1 };
  env.server["POST /finance/intakes"] = () => ({ id: "i1" });
  env.choose.mockImplementation(async () => {
    await Promise.resolve();
    for (const foreground of [false, true]) {
      env.w = { ...env.w, foreground };
      flushSync(() => root.render(<FinanceHelperScreen />));
    }
    return file;
  });
  await show();
  await press("Choose file");
  await settle();
  expect(sent("/finance/intakes")).toHaveLength(1);
  expect(env.stage).toHaveBeenCalledWith("c", "i1", expect.objectContaining({ uri: "file:///p.jpg" }));
});

it("says that reading is switched off and offers the normal form", async () => {
  env.server["POST /finance/intakes"] = () => {
    throw new NativeApiError(422, "invalid", OFF);
  };
  await show();
  await press("Take photo");
  expect(text()).toContain("Reading receipts is not switched on");
  expect(text()).toContain("Fill the form by hand.");
  expect(text()).not.toContain(OFF);
  await press("New expense");
  expect(env.router.push).toHaveBeenCalledWith({ pathname: "/expense/new", params: { company: "c" } });
});

it("sends the same thing again when no answer came", async () => {
  env.server["POST /finance/intakes"] = () => {
    throw new NativeApiError(0, "network", "Network request failed");
  };
  await show();
  await press("Take photo");
  expect(all("Take photo")).toHaveLength(0);
  await press("Try again");
  const [first, second] = sent("/finance/intakes");
  expect(second).toEqual(first);
});

it("reads a file of a link only after the person asks for it", async () => {
  await show({ intake: "i1" });
  expect(text()).toContain("The receipt can be read now");
  expect(sent("/finance/receipt-extractions")).toEqual([]);
  env.server["POST /finance/receipt-extractions"] = () => ({ id: "j1" });
  await press("Read this receipt");
  expect(sent("/finance/receipt-extractions")).toHaveLength(1);
});

it.each([
  [{ status: "rejected", retryable: false }, "We cannot use this file", "Start again"],
  [{ status: "failed", retryable: true }, "The check did not work", "Try again"],
  [{ status: "failed", retryable: false }, "The check stopped", "Start again"],
])("has one next step after the check: %o", async (assessment, words, next) => {
  intake = { ...intake, state: "scanning", assessment };
  env.server["POST /finance/intakes/i1/finalize"] = () => ({ ok: true });
  await show({ intake: "i1" });
  expect(text()).toContain(words);
  await press(next);
  expect(sent("/finance/intakes/i1/finalize")).toEqual(
    assessment.retryable ? [{ expectedVersion: 4, retryAssessment: true, retryKey: "key" }] : [],
  );
});

it("makes a draft only after the uncertain value has its tick", async () => {
  await show({ extraction: "j1" });
  expect(all("I checked this")).toHaveLength(1);
  expect(all("I checked this: What was purchased")).toHaveLength(1);
  await press("Use this, Vendor");
  await press("Use this, Amount");
  await press("Use this, Date");
  await write("What was purchased?", "Steel plates");
  await press("Category");
  await press("Material");
  await press("Make a draft");
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "missing" }));
  expect(text()).toContain("Tick this first, then make the draft.");

  await press("I checked this");
  await press("Make a draft");
  expect(text()).toContain("Ananya Nair, Priya Menon can see the expense and the receipt.");
  expect(sent("/finance/receipt-extractions/j1/accept")).toEqual([]);
  await press("Make the draft");
  expect(sent("/finance/receipt-extractions/j1/accept")).toEqual([
    {
      retryKey: "key", expectedResultRevision: 7, sourceKind: "intake", sourceId: "i1", destinationDepartmentId: "d",
      copyEvidence: true, confirmedUncertainties: ["title"],
      fields: {
        title: "Steel plates", vendor: "Sample Steel", invoiceNumber: "", expenseDate: "2026-12-21", amountMinor: 1_250_050,
        departmentId: "d", categoryId: "cat", description: "", projectId: "", taskId: "", receiptExceptionReason: "",
      },
    },
  ]);
  expect(env.router.replace).toHaveBeenCalledWith({ pathname: "/expense/[id]", params: { id: "e9", company: "c" } });
});

describe("the receipt of an expense", () => {
  const read = (part: object, receiptOf: string) => {
    const saved = {
      id: "e1", createdBy: receiptOf, departmentId: "d", categoryId: "cat", status: "draft", version: 2, title: "Plates",
      vendor: "Sample Steel", amountMinor: 100, currency: "INR", expenseDate: "2026-12-21", receipts: [{ id: "x1" }],
    };
    env.w = { ...env.w, work: { ...env.w.work, expenses: [saved] } };
    env.server["GET /finance/receipt-extractions/j1"] = () => ({
      job: { ...job, sourceKind: "expense_receipt", sourceId: "x1", ...part }, result,
    });
  };
  const fill = async () => {
    await press("Use this, Vendor");
    await press("Use this, Amount");
    await press("Use this, Date");
    await write("What was purchased?", "Steel plates");
    await press("Category");
    await press("Material");
    await press("I checked this");
  };

  it("goes into the new draft only when the sender asks for it", async () => {
    read({}, "me");
    await show({ extraction: "j1" });
    expect(host.innerHTML).toContain("/api/companies/c/expense-receipts/x1");
    await fill();
    // Without the copy the server wants to know why there is no receipt
    expect(all("Why is there no receipt?")).toHaveLength(1);
    await write("Why is there no receipt?", "It is with the first expense");
    await press("Make a draft");
    await press("Make the draft");
    expect(sent("/finance/receipt-extractions/j1/accept")).toEqual([
      expect.objectContaining({
        sourceKind: "expense_receipt", sourceId: "x1", copyEvidence: false,
        fields: expect.objectContaining({ receiptExceptionReason: "It is with the first expense" }),
      }),
    ]);
  });

  it("is copied after a tick", async () => {
    read({}, "me");
    await show({ extraction: "j1" });
    await fill();
    await press("Add the receipt to the expense");
    expect(all("Why is there no receipt?")).toHaveLength(0);
    await press("Make a draft");
    await press("Make the draft");
    expect(sent("/finance/receipt-extractions/j1/accept")).toEqual([
      expect.objectContaining({
        copyEvidence: true, fields: expect.objectContaining({ receiptExceptionReason: "" }),
      }),
    ]);
  });

  it.each([
    ["somebody else who is not in finance", {}, "other", "manager", 0],
    ["finance", {}, "other", "finance", 1],
    ["a draft that has the receipt already", { targetExpenseId: "e1" }, "me", "manager", 0],
  ])("offers the copy only to people who may do it: %s", async (_name, part, receiptOf, role, count) => {
    read(part, receiptOf);
    env.w = { ...env.w, work: { ...env.w.work, me: { ...env.w.work.me, role } } };
    await show({ extraction: "j1" });
    expect(text()).toContain("Found on the receipt");
    expect(all("Add the receipt to the expense")).toHaveLength(count);
  });
});

it("shows nothing of a reading that is not available any more, and forgets the typed words", async () => {
  await show({ extraction: "j1" });
  await write("What was purchased?", "Private words");
  const allowed = env.server["GET /finance/receipt-extractions/j1"];
  env.server["GET /finance/receipt-extractions/j1"] = () => {
    throw new NativeApiError(404, "not_found", "Not found");
  };
  env.w = { ...env.w, recordEpoch: 1 };
  await show({ extraction: "j1" });
  expect(text()).toContain("This is not available any more.");
  expect(text()).not.toContain("Sample Steel");
  env.server["GET /finance/receipt-extractions/j1"] = allowed;
  env.w = { ...env.w, recordEpoch: 2 };
  await show({ extraction: "j1" });
  expect((all("What was purchased?").at(-1) as HTMLInputElement).value).toBe("");
});

it("keeps the typed words while the server is away, and lets the page go only after the draft was made", async () => {
  await show({ extraction: "j1" });
  expect(env.typed).toBe(false);
  await write("What was purchased?", "Steel plates");
  expect(env.typed).toBe(true);
  const works = env.server["GET /finance/receipt-extractions/j1"];
  env.server["GET /finance/receipt-extractions/j1"] = () => {
    throw new NativeApiError(503, "unavailable", "Server words");
  };
  env.w = { ...env.w, recordEpoch: 1 };
  await show({ extraction: "j1" });
  expect(text()).toContain("The file did not load");
  expect(text()).not.toContain("Server words");
  env.server["GET /finance/receipt-extractions/j1"] = works;
  await press("Try again");
  expect((all("What was purchased?").at(-1) as HTMLInputElement).value).toBe("Steel plates");
  for (const label of ["Use this, Vendor", "Use this, Amount", "Use this, Date", "Category", "Material", "I checked this"])
    await press(label);
  await press("Make a draft");
  expect(env.letGo).not.toHaveBeenCalled();
  await press("Make the draft");
  expect(env.letGo).toHaveBeenCalledOnce();
  expect(env.letGo.mock.invocationCallOrder[0]).toBeLessThan(env.router.replace.mock.invocationCallOrder[0]);
});

it("lists what is not finished, and removes a file after one more question", async () => {
  env.server["GET /finance/intakes"] = () => ({ items: [intake] });
  env.server["POST /finance/intakes/i1/cancel"] = () => ({ ok: true });
  await show();
  expect(text()).toContain("bill.jpg");
  await press("Remove, bill.jpg");
  expect(sent("/finance/intakes/i1/cancel")).toEqual([]);
  await press("Remove file");
  expect(sent("/finance/intakes/i1/cancel")).toEqual([{ expectedVersion: 4, retryKey: "key" }]);
});

it("opens each part from its address, and the bank only for finance", async () => {
  await show({ tool: "reconciliation", row: "b1" });
  expect(text()).toContain("Only finance can open bank files");
  const { me } = env.w.work;
  env.w = { ...env.w, work: { ...env.w.work, me: { ...me, role: "finance" } } };
  await show({ tool: "reconciliation", row: "b1" });
  expect(text()).toContain("Bank lines");
  await show({ tool: "statement" });
  expect(text()).toContain("Bank file page");
  env.w = { ...env.w, work: { ...env.w.work, me: { ...me, role: "viewer" } } };
  await show();
  expect(text()).toContain("You cannot open this page");
});
