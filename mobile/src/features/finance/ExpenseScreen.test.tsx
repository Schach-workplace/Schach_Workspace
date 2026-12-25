// @vitest-environment happy-dom
// C-FIN-01: every person and every status gets only the allowed buttons, no decision without a tick, a reason or internet,
// and "approved", "sent" or "saved" only after the server said it. Also the receipts of an expense. Has the cases of
// src/ExpenseDecision.test.tsx.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { CaptureOwner } from "../../captureOwner";
import { keptForms } from "../shell/keepForm";
import { decisionForm, ExpenseScreen } from "./ExpenseScreen";
import { ReceiptScreen } from "./ReceiptScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  strip: null as any,
  expense: {} as any,
  events: [] as any[],
  explain: false,
  owner: null as any, // holds the new receipt, also while the page is closed
  append: vi.fn(async () => {}),
  choose: vi.fn(),
  read: (() => {}) as () => void, // throws: the expense cannot be read
  send: (async () => ({})) as (method: string, body: any) => Promise<unknown>,
  request: vi.fn(),
  typed: new Map<string, unknown>(),
  say: vi.fn(),
  download: vi.fn(async () => {}),
  router: {
    push: vi.fn(), back: vi.fn(), replace: vi.fn(), dismissTo: vi.fn(), setParams: vi.fn(), canGoBack: () => false,
  },
}));
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", token: "t", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("expo-file-system", () => ({ File: class {}, Paths: {} }));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-image-picker", () => ({}));
vi.mock("../chat/logic/mediaDownload", () => ({ downloadPath: env.download }));
vi.mock("../../capture", () => ({
  captureOwner: () => env.owner,
  appendCapture: env.append,
  chooseCapture: env.choose,
  captureImage: env.choose,
}));
vi.mock("../ai/localhelp/LocalHelp", () => ({
  LocalHelp: ({ choices, operation }: any) => createElement("p", {}, `${operation} ${choices[0].source.kind}`),
}));
vi.mock("../goals/useGoal", () => ({ useExplainOffered: () => env.explain }));
vi.mock("../../ramInput", async () => {
  const { useState } = await import("react");
  return {
    useRamInput: (form: string, field: string, initial: unknown) => {
      const [, again] = useState(0);
      const key = `${form}:${field}`;
      return [
        env.typed.get(key) ?? initial,
        (value: unknown) => {
          env.typed.set(key, value);
          again((n) => n + 1);
        },
        () => {
          env.typed.delete(key);
          again((n) => n + 1);
          return true;
        },
      ];
    },
  };
});
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip, retry: async () => {} }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: any) => strip?.state === "off",
  PageFrame: ({ title, subtitle, actions = [], strip, children }: any) =>
    createElement(
      "main", {},
      createElement("h1", {}, title),
      createElement("h2", {}, subtitle),
      actions.map((one: any) => createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      children,
      strip,
    ),
}));
vi.mock("../../ui/FileView", () => ({
  FileView: ({ file }: any) => createElement("p", {}, `File ${file.name} ${file.uri ?? "no picture"}`),
}));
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
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const TICK = "I reviewed this amount, date and evidence";
const person = (id: string, name: string, role: string, departmentId = "d") => ({ id, name, role, departmentId });
const people = {
  founder: person("founder", "Rohan Mehta", "founder", "x"),
  finance: person("finance", "Priya Menon", "finance", "x"),
  head: person("head", "Vikram Shah", "head"),
  sender: person("sender", "Ananya Nair", "manager"),
  viewer: person("viewer", "Dev Kulkarni", "viewer"),
};
const photo = { uri: "file:///photo.jpg", name: "photo.jpg", mime: "image/jpeg", size: 2048, delete: () => {} };
const refusal = (status: number, code = "invalid", message = "No") => Object.assign(new Error(message), { status, code });

let root: Root;
let host: HTMLElement;
const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const open = () => settle(() => root.render(<ExpenseScreen id="e" />));
const openReceipt = (id = "") => settle(() => root.render(<ReceiptScreen id="e" receiptId={id} />));
const signIn = (me: keyof typeof people) => {
  const financeScope = { head: "department", sender: "personal", viewer: "none", founder: "company", finance: "company" }[me];
  env.w = { ...env.w, session: { user: { id: me } }, work: { ...env.w.work, me: people[me], financeScope } };
};
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    // An open sheet lies over the page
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
const sent = () => env.request.mock.calls.filter(([, method]) => method && method !== "GET");
const lastMessage = () => env.say.mock.lastCall?.[0];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  keptForms.clear();
  env.typed.clear();
  env.strip = null;
  env.events = [];
  env.explain = false;
  clearAllBusinessAttempts();
  env.owner = new CaptureOwner({
    serverOrigin: "https://fixture.test", companyId: "c", userId: "founder", targetKind: "expense", targetId: "e",
  });
  env.choose.mockImplementation(async () => env.owner.select({ ...photo }));
  env.read = () => {};
  env.send = async () => ({});
  env.request.mockImplementation(async (_path: string, method = "GET", body?: unknown) => {
    if (method !== "GET") return env.send(method, body);
    env.read();
    return { expense: structuredClone(env.expense), people: Object.values(people), financeEvents: env.events };
  });
  env.expense = {
    id: "e", code: "EXP-0007", title: "Safety training", description: "", status: "submitted", version: 3,
    amountMinor: 1_250_000, currency: "INR", createdBy: "sender", departmentId: "d", categoryId: "cat",
    vendor: "Sample Safety Academy", invoiceNumber: "SSA-2041", expenseDate: "2026-12-21", receiptExceptionReason: "",
    submittedAt: "2026-12-22T06:00:00Z", receipts: [{ id: "r1", fileName: "bill.jpg", mimeType: "image/jpeg", size: 1024 }],
  };
  env.w = {
    company: "c", foreground: true, recordEpoch: 0, attentionEpoch: 0, refresh: vi.fn(async () => {}),
    work: {
      company: { id: "c", timezone: "Asia/Kolkata", currency: "INR" }, people: Object.values(people),
      departments: [{ id: "d", name: "Manufacturing" }], expenseCategories: [{ id: "cat", name: "Training", active: true }],
      budgets: [{
        id: "b", departmentId: "d", name: "Year", amountMinor: 2_000_000, currency: "INR", startDate: "2026-04-01",
        endDate: "2027-03-31", status: "active", notes: "", version: 1,
      }],
      expenses: [], tasks: [], projects: [],
    },
  };
  signIn("founder");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("what the page shows", () => {
  it("has every fact that the approver needs", async () => {
    await open();
    for (const words of [
      "Safety training", "Expense, EXP-0007", "Waiting for approval", "₹12,500.00", "Ananya Nair, 22 Dec",
      "Sample Safety Academy", "SSA-2041", "Manufacturing", "Training", "₹7,500.00 left after this",
    ])
      expect(host.textContent).toContain(words);
  });

  it("opens the receipt", async () => {
    await open();
    await press("Receipt, bill.jpg");
    expect(env.router.push).toHaveBeenCalledWith({
      pathname: "/expense/receipt", params: { id: "e", company: "c", receipt: "r1" },
    });
  });

  it("shows who approved it, the payment, and what happened", async () => {
    Object.assign(env.expense, {
      status: "paid", reviewedBy: "founder", reviewedAt: "2026-12-22T09:00:00Z", reviewNote: "Verified",
      paidBy: "finance", paidAt: "2026-12-23T09:00:00Z", paidDate: "2026-12-23", paymentMethod: "cash",
      paymentReference: "QA-PAID-10",
    });
    env.events = [
      { id: "1", userId: "sender", action: "expense_submitted", detail: "EXP-0007 was sent", createdAt: "2026-12-22T06:00:00Z" },
      { id: "2", userId: "finance", action: "payment_recorded", detail: "Fixture payment", createdAt: "2026-12-23T09:00:00Z" },
    ];
    await open();
    for (const words of ["Rohan Mehta, 22 Dec", "Verified", "Cash", "QA-PAID-10", "Priya Menon, 23 Dec"])
      expect(host.textContent).toContain(words);
    expect(host.textContent).not.toContain("Fixture payment");
    await press("What happened, 2 steps");
    for (const words of ["Sent for approval", "EXP-0007 was sent", "Payment recorded", "Fixture payment"])
      expect(host.textContent).toContain(words);
  });

  it("says Rejected with the reason, and what the sender does then", async () => {
    Object.assign(env.expense, { status: "rejected", reviewedBy: "founder", reviewNote: "The bill is not readable." });
    signIn("sender");
    await open();
    expect(host.textContent).toContain("Rejected");
    expect(host.textContent).toContain("Correct it and send it again.");
    expect(host.textContent).toContain("The bill is not readable.");
    expect(all("Send for approval")).toHaveLength(1);
    await press("Correct");
    expect(env.router.push).toHaveBeenLastCalledWith({ pathname: "/expense/new", params: { id: "e", company: "c" } });
  });

  it("shows nothing of an expense that this person may not see, and forgets the typed words", async () => {
    await open();
    await press("Reject");
    await write("Tell Ananya why", "The bill is not readable");
    expect(keptForms.has(decisionForm("c", "e"))).toBe(true);
    env.read = () => {
      throw refusal(404, "not_found");
    };
    env.w = { ...env.w, recordEpoch: 1 };
    await open();
    expect(host.textContent).toContain("You cannot open this expense");
    expect(host.textContent).not.toContain("Safety training");
    expect(keptForms.unsaved).toBe(false);
  });

  it("offers Try again when the expense did not load", async () => {
    env.read = () => {
      throw refusal(0, "network");
    };
    await open();
    expect(host.textContent).toContain("The expense did not load");
    env.read = () => {};
    await press("Try again");
    expect(host.textContent).toContain("Safety training");
  });
});

describe("who gets which button", () => {
  it.each([
    ["founder", "submitted", ["Approve", "Reject"]],
    ["finance", "submitted", ["Approve", "Reject"]],
    ["head", "submitted", ["Approve", "Reject"]],
    ["sender", "submitted", ["Take back"]],
    ["viewer", "submitted", []],
    ["sender", "draft", ["Correct", "Send for approval"]],
    ["sender", "rejected", ["Correct", "Send for approval"]],
    ["founder", "draft", []],
    ["finance", "approved", ["Pay"]],
    ["head", "approved", []],
    ["sender", "approved", []],
    ["viewer", "approved", []],
    ["finance", "paid", []],
    ["sender", "paid", []],
    ["founder", "void", []],
    ["sender", "void", []],
  ] as const)("%s, %s", async (me, status, buttons) => {
    env.expense.status = status;
    signIn(me);
    await open();
    const shown = ["Approve", "Reject", "Take back", "Correct", "Send for approval", "Pay"].filter(
      (label) => all(label).length > 0,
    );
    expect(shown).toEqual(buttons);
  });

  it.each([
    ["sender", "draft", true],
    ["sender", "submitted", true],
    ["sender", "approved", false],
    ["founder", "approved", true],
    ["head", "approved", true],
    ["finance", "submitted", false],
    ["finance", "paid", false],
    ["viewer", "approved", false],
  ] as const)("may cancel: %s, %s, %s", async (me, status, allowed) => {
    env.expense.status = status;
    signIn(me);
    await open();
    if (all("More for this expense").length) await press("More for this expense");
    expect(all("Cancel this expense").length > 0).toBe(allowed);
  });

  it("does not let finance pay or cancel the own expense", async () => {
    Object.assign(env.expense, { status: "approved", createdBy: "finance" });
    signIn("finance");
    await open();
    expect(all("Pay")).toEqual([]);
    await press("More for this expense");
    expect(all("Cancel this expense")).toEqual([]);
  });

  it("never lets a founder decide about the own expense", async () => {
    env.expense.createdBy = "founder";
    await open();
    expect([...all("Approve"), ...all("Reject"), ...all(TICK)]).toEqual([]);
    expect(host.textContent).toContain("This is your own expense. Someone else must approve it.");
  });
});

describe("approve", () => {
  it("needs the tick first", async () => {
    await open();
    await press("Approve");
    expect(lastMessage()).toEqual({ kind: "missing", title: "Tick the box to say you reviewed it" });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("says approved only after the server said it, and goes back", async () => {
    let answer: (value: unknown) => void = () => {};
    env.send = () => new Promise((resolve) => (answer = resolve));
    await open();
    await press(TICK);
    await press("Approve");
    expect(host.textContent).toContain("Sample Safety Academy, for Manufacturing");
    await press("Approve ₹12,500.00");
    expect(sent()).toEqual([
      ["/companies/c/expenses/e/transition", "POST", { version: 3, action: "approve", note: "", overrideReason: "" }],
    ]);
    expect(env.say).not.toHaveBeenCalled();
    await settle(() => answer({}));
    expect(lastMessage()).toEqual({ kind: "done", title: "Expense approved", detail: "Finance can pay it now." });
    expect(env.router.replace).toHaveBeenCalledWith({ pathname: "/(tabs)/inbox", params: { company: "c" } });
  });

  it.each(["Approve", "Reject"])("does nothing without internet and says so: %s", async (label) => {
    env.strip = { state: "off" };
    await open();
    await press(label);
    expect(sent()).toEqual([]);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(lastMessage()).toMatchObject({
      kind: "failed",
      title: label === "Approve" ? "Approving needs internet" : "Rejecting needs internet",
      detail: label === "Approve" ? "Nothing was approved." : "Nothing was rejected.",
    });
  });

  it("does not say no internet when only the server is away", async () => {
    env.strip = { state: "off", server: true };
    await open();
    await press("Reject");
    expect(env.say).not.toHaveBeenCalled();
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("sends again after a failure, but not after the person left the page", async () => {
    env.send = async () => {
      throw refusal(500);
    };
    await open();
    await press(TICK);
    await press("Approve");
    await press("Approve ₹");
    const failed = lastMessage();
    expect(failed).toMatchObject({
      kind: "failed", title: "Could not approve", detail: "Nothing was changed. Try again in a moment.",
    });
    expect(env.router.replace).not.toHaveBeenCalled();
    await settle(() => failed.action.onPress());
    expect(sent()).toHaveLength(2);
    const again = lastMessage();
    await settle(() => root.render(null));
    await settle(() => again.action.onPress());
    expect(sent()).toHaveLength(2);
    expect(lastMessage().kind).toBe("info");
  });

  it("only looks after a lost answer, and never sends twice", async () => {
    env.send = async () => {
      env.read = () => {
        throw refusal(0, "network");
      };
      throw refusal(0, "network");
    };
    await open();
    await press(TICK);
    await press("Approve");
    await press("Approve ₹");
    expect(lastMessage().title).toBe("We do not know yet if it was approved");
    expect(all("Approve")).toEqual([]);
    env.read = () => {};
    Object.assign(env.expense, { version: 4, status: "approved", reviewedBy: "founder" });
    await press("Check again");
    expect(sent()).toHaveLength(1);
    expect(lastMessage().title).toBe("Expense approved");
  });

  it("shows the expense as it is now when someone else was faster", async () => {
    env.send = async () => {
      Object.assign(env.expense, { version: 4, status: "approved", reviewedBy: "finance" });
      throw refusal(409, "version_conflict");
    };
    await open();
    await press(TICK);
    await press("Approve");
    await press("Approve ₹");
    expect(lastMessage()).toEqual({ kind: "info", title: "Someone changed this expense", detail: "Look at it again." });
    expect(host.textContent).toContain("Priya Menon");
    expect(all(TICK)).toEqual([]);
  });

  it("keeps the tick when the lists are read again, and clears it with a new version", async () => {
    await open();
    await press(TICK);
    env.w = { ...env.w, attentionEpoch: 1 };
    await open();
    expect(all(TICK)[0].getAttribute("aria-checked")).toBe("true");
    env.expense.version = 4;
    env.expense.receipts.push({ id: "r2", fileName: "new.pdf" });
    env.w = { ...env.w, recordEpoch: 1 };
    await open();
    expect(all(TICK)[0].getAttribute("aria-checked")).toBe("false");
  });

  it("sends a head to finance when it is more than the budget", async () => {
    env.w.work.budgets[0].amountMinor = 1_000_000;
    signIn("head");
    await open();
    expect(host.textContent).toContain("Ask finance to approve it.");
    expect(host.textContent).toContain("₹2,500.00 too much");
    expect(all("Approve")).toEqual([]);
    expect(all("Reject")).toHaveLength(1);
  });

  it("asks finance for a reason when it is more than the budget", async () => {
    env.w.work.budgets[0].amountMinor = 1_000_000;
    signIn("finance");
    await open();
    await press(TICK);
    await press("Approve");
    await press("Approve ₹");
    expect(sent()).toEqual([]);
    expect(host.textContent).toContain("Write a reason of 12 characters or more.");
    await write("Why do you approve it?", "The course cannot wait");
    await press("Approve ₹");
    expect(sent()[0][2]).toMatchObject({ note: "", overrideReason: "The course cannot wait" });
    expect(keptForms.unsaved).toBe(false);
  });

  it("asks for the reason in the sheet when only the server knows about the budget", async () => {
    env.send = async () => {
      throw refusal(400, "invalid", "This approval exceeds the available budget.");
    };
    await open();
    await press(TICK);
    await press("Approve");
    await press("Approve ₹");
    expect(all("Why do you approve it?").length).toBeGreaterThan(0);
    expect(env.say).not.toHaveBeenCalled();
  });

  it("needs a note only when there is no receipt", async () => {
    Object.assign(env.expense, { receipts: [], receiptExceptionReason: "The driver lost the bill." });
    await open();
    expect(host.textContent).toContain("The driver lost the bill.");
    await press(TICK);
    await press("Approve");
    await press("Approve ₹");
    expect(sent()).toEqual([]);
    await write("There is no receipt.", "I called the vendor");
    await press("Approve ₹");
    expect(sent()[0][2]).toMatchObject({ note: "I called the vendor", overrideReason: "" });
  });
});

describe("reject", () => {
  it("needs a real reason, and the words count as unsaved until they are sent", async () => {
    await open();
    await press("Reject");
    await write("Tell Ananya why", "No");
    await press("Reject expense");
    expect(sent()).toEqual([]);
    expect(host.textContent).toContain("Write 12 characters or more. You have 2.");
    await write("Tell Ananya why", "The bill is not readable");
    expect(keptForms.has(decisionForm("c", "e"))).toBe(true);
    await press("Reject expense");
    expect(sent()[0][2]).toMatchObject({ version: 3, action: "reject", note: "The bill is not readable" });
    expect(lastMessage()).toEqual({ kind: "refused", title: "Expense rejected", detail: "Ananya can see your reason." });
    expect(keptForms.unsaved).toBe(false);
  });

  it("keeps the words when it did not work", async () => {
    env.send = async () => {
      throw refusal(500);
    };
    await open();
    await press("Reject");
    await write("Tell Ananya why", "The bill is not readable");
    await press("Reject expense");
    expect(lastMessage().title).toBe("Could not reject");
    await press("Reject");
    expect((all("Tell Ananya why").at(-1) as HTMLTextAreaElement).value).toBe("The bill is not readable");
  });
});

describe("the sender", () => {
  beforeEach(() => {
    env.expense.status = "draft";
    signIn("sender");
  });

  it("looks at everything once more, then sends it", async () => {
    await open();
    await press("Send for approval");
    expect(host.textContent).toContain("Check and send");
    expect(sent()).toEqual([]);
    await press("Send for approval");
    expect(sent()).toEqual([
      ["/companies/c/expenses/e/transition", "POST", { version: 3, action: "submit", note: "", overrideReason: "" }],
    ]);
    expect(lastMessage()).toEqual({ kind: "done", title: "Expense sent", detail: "It is waiting for approval." });
    expect(env.router.replace).not.toHaveBeenCalled();
    expect(all("Send for approval")).toEqual([]); // not a second time
  });

  it("says what is missing before it sends", async () => {
    env.expense.receipts = [];
    env.w.work.expenseCategories[0].receiptRequired = true;
    await open();
    await press("Send for approval");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(lastMessage()).toMatchObject({ kind: "missing", detail: "Tap Correct to change it." });
    expect(lastMessage().title).toContain("needs a receipt");
  });

  it("takes it back only after a question", async () => {
    env.expense.status = "submitted";
    await open();
    await press("Take back");
    expect(host.textContent).toContain("Take this expense back?");
    expect(sent()).toEqual([]);
    await press("Take back");
    expect(sent()[0][2]).toEqual({ version: 3, action: "withdraw", note: "", overrideReason: "" });
    expect(lastMessage()).toEqual({ kind: "done", title: "Expense taken back", detail: "It is a draft again." });
  });

  it("sends nothing without internet and says so", async () => {
    env.strip = { state: "off" };
    await open();
    await press("Send for approval");
    expect(sent()).toEqual([]);
    expect(lastMessage()).toMatchObject({ kind: "failed", title: "Sending needs internet", detail: "Nothing was sent." });
  });
});

describe("pay", () => {
  beforeEach(() => {
    env.expense.status = "approved";
    signIn("finance");
  });
  const fill = async () => {
    await press("Pay");
    await press("Today");
    await press("UPI");
    await write("Reference", "  UPI-42  ");
    await press(TICK);
  };

  it("sends exactly what was written", async () => {
    await open();
    await fill();
    expect(sent()).toEqual([]);
    expect(keptForms.unsaved).toBe(true);
    await press("Save payment");
    expect(sent()).toEqual([
      [
        "/companies/c/expenses/e/transition", "POST",
        {
          version: 3, action: "pay", note: "", overrideReason: "", paidDate: "2026-12-24", paymentMethod: "upi",
          paymentReference: "UPI-42",
        },
      ],
    ]);
    expect(lastMessage()).toEqual({ kind: "done", title: "Payment saved" });
    expect(keptForms.unsaved).toBe(false);
    expect(all("Pay")).toEqual([]);
  });

  it("only looks after a lost answer, and never pays twice", async () => {
    env.send = async () => {
      env.read = () => {
        throw refusal(0, "network");
      };
      throw refusal(0, "network");
    };
    await open();
    await fill();
    await press("Save payment");
    expect(lastMessage().title).toBe("We do not know yet if it was saved");
    expect(all("Pay")).toEqual([]);
    env.read = () => {};
    Object.assign(env.expense, { version: 4, status: "paid", paidBy: "finance" });
    await press("Check again");
    expect(sent()).toHaveLength(1);
    expect(lastMessage().title).toBe("Payment saved");
  });

  it("keeps the words when nothing was saved, and shows the sheet again before it sends again", async () => {
    env.send = async () => {
      throw refusal(0, "network");
    };
    await open();
    await fill();
    await press("Save payment");
    const failed = lastMessage();
    expect(failed).toMatchObject({ title: "Payment not saved", detail: "Nothing was changed. Check your connection." });
    await settle(() => failed.action.onPress());
    expect(sent()).toHaveLength(1);
    expect((all("Reference").at(-1) as HTMLInputElement).value).toBe("  UPI-42  ");
  });

  it("shows a refusal at the field where it belongs", async () => {
    env.send = async () => {
      throw refusal(400, "invalid", "Payment date must be on or after the expense date.");
    };
    await open();
    await fill();
    await press("Save payment");
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain(
      "Choose a day from the day of the expense to today.",
    );
    expect(env.say).not.toHaveBeenCalled();
  });
});

describe("the three dots", () => {
  const cancel = async () => {
    await press("More for this expense");
    await press("Cancel this expense");
    await write("Why do you cancel it?", "Duplicate supplier invoice");
  };

  it("cancels with a reason, which counts as unsaved until it is sent", async () => {
    env.expense.status = "approved";
    await open();
    await press("More for this expense");
    await press("Cancel this expense");
    await press("Cancel expense");
    expect(sent()).toEqual([]);
    await write("Why do you cancel it?", "Duplicate supplier invoice");
    expect(keptForms.has(decisionForm("c", "e"))).toBe(true);
    await press("Cancel expense");
    expect(sent()[0][2]).toEqual({
      version: 3, action: "void", note: "Duplicate supplier invoice", overrideReason: "",
    });
    expect(lastMessage()).toEqual({ kind: "done", title: "Expense cancelled" });
    expect(keptForms.unsaved).toBe(false);
  });

  it.each([403, 404])("shows nothing when a decision is refused with %i and it cannot be read any more", async (status) => {
    env.expense.status = "approved";
    env.send = async () => {
      env.read = () => {
        throw refusal(status);
      };
      throw refusal(status);
    };
    await open();
    await cancel();
    await press("Cancel expense");
    expect(host.textContent).toContain("You cannot open this expense");
    expect(host.textContent).not.toContain("₹12,500.00");
    expect(host.textContent).not.toContain("Safety training");
    expect(sent()).toHaveLength(1);
    expect(keptForms.unsaved).toBe(false);
  });

  it("adds a receipt, and reads the expense again", async () => {
    await open();
    await press("More for this expense");
    await press("Add a receipt");
    await press("Choose file");
    expect(env.append).not.toHaveBeenCalled(); // only after the person looked at it
    const reads = env.request.mock.calls.length;
    await press("Add receipt");
    expect(env.append).toHaveBeenCalledOnce();
    expect(lastMessage()).toEqual({ kind: "done", title: "Receipt added", detail: "photo.jpg" });
    expect(env.w.refresh).toHaveBeenCalledWith("finance");
    expect(env.request.mock.calls.length).toBeGreaterThan(reads);
  });

  it("opens the photo that the camera brought back", async () => {
    await open();
    expect(all("Add receipt")).toEqual([]);
    await settle(() => env.owner.select({ ...photo }));
    expect(host.textContent).toContain("Add this photo?");
    expect(all("Add receipt")).toHaveLength(1);
    expect(env.append).not.toHaveBeenCalled();
  });

  it("reads a receipt, and explains the expense only when the server offers it", async () => {
    await open();
    await press("More for this expense");
    expect(all("Explain this expense")).toEqual([]);
    await press("Read the receipt");
    expect(sent()).toEqual([]);
    env.send = async () => ({ id: "j1" });
    await press("Read this receipt");
    expect(sent()[0][0]).toBe("/companies/c/finance/receipt-extractions");
    expect(env.router.push).toHaveBeenCalledWith({
      pathname: "/finance/assistance", params: { company: "c", extraction: "j1" },
    });
    env.explain = true;
    await open();
    await press("More for this expense");
    await press("Explain this expense");
    expect(host.textContent).toContain("report_explanation expense_fields");
  });
});

describe("the receipts", () => {
  const two = [
    { id: "r1", fileName: "bill.jpg", mimeType: "image/jpeg", size: 1024 },
    { id: "r2", fileName: "bill.pdf", mimeType: "application/pdf", size: 2048 },
  ];

  it("shows one photo, and saves or shares it", async () => {
    await openReceipt("r1");
    expect(host.textContent).toContain("EXP-0007, 1 photo");
    expect(host.textContent).toContain("https://fixture.test/api/companies/c/expense-receipts/r1");
    await press("Save or share");
    expect(env.download).toHaveBeenCalledWith("/companies/c/expense-receipts/r1", "r1");
    expect(all("Remove receipt")).toEqual([]); // sent already
  });

  it("goes from one to the next", async () => {
    env.expense.receipts = two;
    await openReceipt("r1");
    expect(host.textContent).toContain("EXP-0007, 1 of 2");
    expect(all("Previous receipt")).toEqual([]);
    await press("Next receipt");
    expect(env.router.setParams).toHaveBeenCalledWith({ receipt: "r2" });
    await openReceipt("r2");
    expect(host.textContent).toContain("2 of 2");
    expect(host.textContent).toContain("bill.pdf no picture");
    expect(all("Next receipt")).toEqual([]);
  });

  it("removes one from an own draft, after a question", async () => {
    Object.assign(env.expense, { status: "draft", receipts: two });
    signIn("sender");
    await openReceipt("r1");
    await press("Remove receipt");
    expect(sent()).toEqual([]);
    expect(host.textContent).toContain("Remove this receipt?");
    await press("Remove receipt");
    expect(sent()[0].slice(0, 2)).toEqual(["/companies/c/expenses/e/receipts/r1", "DELETE"]);
    expect(lastMessage()).toEqual({ kind: "done", title: "Receipt removed" });
    expect(env.router.setParams).toHaveBeenCalledWith({ receipt: "r2" });
  });

  it("goes back to the expense after the last one", async () => {
    env.expense.status = "draft";
    signIn("sender");
    await openReceipt("r1");
    await press("Remove receipt");
    await press("Remove receipt");
    expect(env.router.dismissTo).toHaveBeenCalledWith({ pathname: "/expense/[id]", params: { id: "e", company: "c" } });
  });

  it("removes nothing without internet", async () => {
    env.expense.status = "draft";
    env.strip = { state: "off" };
    signIn("sender");
    await openReceipt("r1");
    await press("Remove receipt");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(lastMessage()).toMatchObject({ kind: "failed", title: "Removing needs internet" });
  });

  it("says when a receipt is not there, or not for this person", async () => {
    await openReceipt("other");
    expect(host.textContent).toContain("This receipt is not there");
    env.read = () => {
      throw refusal(403, "forbidden");
    };
    env.w = { ...env.w, recordEpoch: 1 };
    await openReceipt("r1");
    expect(host.textContent).toContain("You cannot open this expense");
  });
});
