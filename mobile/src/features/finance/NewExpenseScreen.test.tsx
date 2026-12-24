// @vitest-environment happy-dom
// C-FIN-02: the right words at the right field, and no day in the future. Also the sheet, the messages and leaving.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { NativeApiError } from "../../client";
import { keptForms } from "../shell/keepForm";
import type { AppMessage } from "../shell/messages";
import { NewExpenseScreen } from "./NewExpenseScreen";
import { clearExpenseRounds } from "./useReceiptUpload";

const env = vi.hoisted(() => ({
  client: { endpoint: "https://work.example.test", generation: 1, request: vi.fn() },
  w: {} as any,
  say: vi.fn(),
  strip: null as { state: string } | null,
  large: false,
  append: vi.fn(),
  camera: vi.fn(),
  permission: vi.fn(),
  router: { back: vi.fn(), canGoBack: vi.fn(() => true), dismissTo: vi.fn(), push: vi.fn(), replace: vi.fn() },
  held: false,
  leave: (_options: { repeat: () => void }) => {},
  free: vi.fn(),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: env.permission,
  launchCameraAsync: env.camera,
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: vi.fn() }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: class {
    uri: string;
    exists = true;
    size = 2048;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    async copy() {}
    delete() {}
  },
}));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean, callback: typeof env.leave) => {
    env.held = held;
    env.leave = callback;
    return env.free;
  },
}));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../capture", () => ({ appendCapture: env.append, companyFileIntent: () => ({}) }));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip, retry: () => {} }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ title, children, strip }: { title: string; children?: ReactNode; strip?: ReactNode }) => (
    <main aria-label={title}>
      {children}
      <footer>{strip}</footer>
    </main>
  ),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, onClose, children, actions }: {
    open: boolean; title: string; onClose: () => void; children?: ReactNode; actions?: ReactNode;
  }) =>
    open ? (
      <section role="dialog" aria-label={`Sheet ${title}`}>
        <button aria-label="Close" onClick={onClose} />
        {children}
        {actions}
      </section>
    ) : null,
}));
vi.mock("../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: env.large ? 2 : 1, large: env.large }),
  useReduceMotion: () => true,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const workspace = (me: object = {}, work: object = {}) => ({
  company: "c",
  foreground: true,
  policyEpoch: 1,
  recordEpoch: 0,
  attentionEpoch: 0,
  session: { user: { id: "me" } },
  refresh: vi.fn(async () => {}),
  work: {
    readBasis: "one",
    financeScope: "department",
    me: { id: "me", name: "Ananya Nair", role: "founder", departmentId: "d1", ...me },
    company: { id: "c", timezone: "Asia/Kolkata", currency: "INR" },
    people: [],
    departments: [{ id: "d1", name: "Site operations" }, { id: "d2", name: "Design" }],
    projects: [{ id: "p1", name: "Phoenix Tower", departmentId: "d1" }, { id: "p2", name: "Other", departmentId: "d2" }],
    tasks: [{ id: "t1", title: "Check formwork", code: "T-1", departmentId: "d1", projectId: "p1" }],
    expenses: [],
    expenseCategories: [
      { id: "k1", name: "Training", active: true },
      { id: "k2", name: "Material", active: true, receiptRequired: true },
      { id: "k3", name: "Old", active: false },
    ],
    ...work,
  },
});

// What the server has
let stored: Record<string, any>;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  env.router.canGoBack.mockReturnValue(true);
  env.client.generation = 1;
  stored = {};
  env.client.request.mockReset().mockImplementation(async (path: string, method = "GET", body: any = {}) => {
    const id = path.split("/")[4];
    if (method === "POST" && !id) {
      const fields = { ...body };
      delete fields.retryKey;
      stored.e1 = { ...fields, id: "e1", status: "draft", version: 1, currency: "INR", createdBy: "me", receipts: [] };
      return { id: "e1" };
    }
    if (method === "GET") return { expense: structuredClone(stored[id]) };
    if (path.endsWith("/transition")) stored[id].status = "submitted";
    else Object.assign(stored[id], body);
    stored[id].version++;
    return {};
  });
  env.append.mockReset().mockImplementation(async (scope: { targetId: string }, file: { name: string }) => {
    stored[scope.targetId].receipts.push({ id: "r1", fileName: file.name });
    stored[scope.targetId].version++;
  });
  env.permission.mockReset().mockResolvedValue({ granted: true });
  env.camera.mockReset().mockResolvedValue({
    canceled: false, assets: [{ uri: "camera.jpg", fileName: "Photo.jpg", mimeType: "image/jpeg" }],
  });
  env.strip = null;
  env.large = false;
  env.w = workspace();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  clearAllBusinessAttempts();
  clearExpenseRounds();
  keptForms.clear();
});

const show = (expenseId?: string) => act(async () => root.render(<NewExpenseScreen expenseId={expenseId} />));
/** The part with exactly this spoken label, or the first that begins with it. The last sheet lies on top. */
const find = (label: string) => {
  const all = [...host.querySelectorAll<HTMLElement>("[aria-label]")];
  return (
    all.findLast((one) => one.getAttribute("aria-label") === label) ??
    all.find((one) => one.getAttribute("aria-label")!.startsWith(`${label},`))
  );
};
const press = (label: string) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500); // two taps close together are one double tap
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const type = (label: string, value: string) =>
  act(async () => {
    const field = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const valueOf = (label: string) => (find(label) as HTMLInputElement).value;
const note = () => host.querySelector("footer")!.textContent;
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((one) => one.textContent);
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;
const sent = (method: string, end = "") =>
  env.client.request.mock.calls.filter(([path, how]) => how === method && path.endsWith(end)).map(([, , body]) => body);
const fillIn = async (category = "Training") => {
  await type("Amount in rupees", "12500.5");
  await type("What was purchased?", "Safety refresher material");
  await type("Vendor", "SafeWorks");
  await press("Tuesday");
  await press("Category");
  await press(category);
};

describe("sending", () => {
  it("checks everything once more, with the category, then sends", async () => {
    await show();
    await fillIn();
    expect(note()).toContain("Ready to check");
    await press("Check and send");
    const sheet = host.querySelector('[role="dialog"]')!;
    const facts = [...sheet.querySelectorAll("[aria-label]")].map((one) => one.getAttribute("aria-label"));
    expect(facts).toEqual(expect.arrayContaining([
      "Amount, ₹12,500.50", "Bought, Safety refresher material", "Vendor, SafeWorks", "Date, Tuesday 22 December",
      "For, Site operations", "Category, Training", "Change something", "Send for approval",
    ]));
    expect(sent("POST")).toEqual([]);

    await press("Send for approval");
    expect(sent("POST", "/expenses")).toEqual([
      {
        title: "Safety refresher material", vendor: "SafeWorks", invoiceNumber: "", expenseDate: "2026-12-22",
        amountMinor: 1250050, departmentId: "d1", categoryId: "k1", description: "", receiptExceptionReason: "",
        projectId: "", taskId: "", retryKey: expect.any(String),
      },
    ]);
    expect(stored.e1.status).toBe("submitted");
    expect(said()).toEqual({ kind: "done", title: "Expense sent", detail: "It is waiting for approval." });
    expect(env.free).toHaveBeenCalledOnce();
    expect(env.router.back).toHaveBeenCalledOnce();
    expect(env.w.refresh).toHaveBeenCalledWith("finance");
    expect(keptForms.unsaved).toBe(false);
  });

  it("goes back to the form without sending", async () => {
    await show();
    await fillIn();
    await press("Check and send");
    await press("Change something");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(valueOf("Vendor")).toBe("SafeWorks");
    expect(sent("POST")).toEqual([]);
  });

  it("saves a draft, and makes only one for a double tap", async () => {
    await show();
    await fillIn();
    await act(async () => {
      vi.setSystemTime(Date.now() + 500);
      const button = find("Save draft")!;
      button.click();
      vi.setSystemTime(Date.now() + 500);
      button.click();
    });
    expect(sent("POST", "/expenses")).toHaveLength(1);
    expect(sent("POST", "/transition")).toEqual([]);
    expect(said()).toMatchObject({ kind: "done", title: "Draft saved" });
  });

  it("goes to Home when no page is under it", async () => {
    env.router.canGoBack.mockReturnValue(false);
    await show();
    await fillIn();
    await press("Save draft");
    expect(env.router.dismissTo).toHaveBeenCalledWith({ pathname: "/(tabs)/home", params: { company: "c" } });
  });

  it("sends nothing without internet, and keeps the form", async () => {
    env.strip = { state: "off" };
    await show();
    await fillIn();
    await press("Save draft");
    expect(said()).toMatchObject({ kind: "failed", title: "Not saved yet", detail: "Keep the app open or try again." });
    expect(sent("POST")).toEqual([]);
    expect(valueOf("Vendor")).toBe("SafeWorks");
  });

  it("locks the form after a lost answer. Try again makes no second expense", async () => {
    env.client.request.mockRejectedValueOnce(new NativeApiError(0, "network", "Cannot reach the server."));
    await show();
    await fillIn();
    await press("Save draft");
    expect(said()).toMatchObject({ kind: "failed", title: "We do not know if the expense was saved" });
    expect(host.textContent).toContain("The form is locked.");
    await press("Try again");
    const [first, second] = sent("POST", "/expenses");
    expect(second).toEqual(first);
    expect(said()).toMatchObject({ kind: "done", title: "Draft saved" });
    // The card of the first try is still in the hand of the person
    await act(async () => env.say.mock.calls[0][0].action.onPress());
    expect(sent("POST", "/expenses")).toHaveLength(2);
  });
});

describe("something is missing or wrong", () => {
  it("names the first thing, counts the rest, and sends nothing", async () => {
    await show();
    expect(note()).toContain("Amount is missing");
    expect(alerts()).toEqual([]);
    await press("Check and send");
    expect(alerts()).toEqual([
      "Enter the amount.", "Write what was purchased.", "Write the vendor.", "Choose the day of the expense.",
      "Choose a category.",
    ]);
    expect(said()).toEqual({ kind: "missing", title: "5 things are missing", detail: "Enter the amount." });
    expect(document.activeElement).toBe(find("Amount in rupees"));
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(env.client.request).not.toHaveBeenCalled();
  });

  it("refuses an amount of 0", async () => {
    await show();
    await fillIn();
    await type("Amount in rupees", "0");
    await press("Save draft");
    expect(alerts()).toEqual(["Enter an amount above 0."]);
  });

  it("has no day in the future", async () => {
    await show();
    await press("Pick a date");
    expect(find("Wed 23 Dec 2026")).toBeTruthy();
    expect(find("Fri 25 Dec 2026")).toBeUndefined();
  });

  it("asks for the receipt when the category needs one, or for the reason", async () => {
    await show();
    await fillIn("Material");
    expect(note()).toContain("Receipt is missing");
    await press("Check and send");
    expect(alerts()).toEqual(["This category needs a receipt. Add one, or say why there is none."]);
    await press("I have no receipt");
    expect(note()).toContain("Reason is missing");
    await type("Why is there no receipt?", "Lost it");
    expect(alerts()).toEqual(["Write at least 12 letters."]);
    await type("Why is there no receipt?", "The shop had no printer.");
    await press("Check and send");
    await press("Send for approval");
    expect(sent("POST", "/expenses")[0]).toMatchObject({ receiptExceptionReason: "The shop had no printer." });
  });

  it("saves a draft also without the receipt that sending needs", async () => {
    await show();
    await fillIn("Material");
    await press("Save draft");
    expect(said()).toMatchObject({ kind: "done", title: "Draft saved" });
  });

  it("shows a no of the server at its field, until the field changes", async () => {
    env.client.request.mockRejectedValueOnce(
      new NativeApiError(422, "validation", "This vendor and invoice number already belong to a non-void expense in this company."),
    );
    await show();
    await fillIn();
    await type("Invoice number", "INV-1");
    await press("Save draft");
    expect(alerts()).toEqual(["This invoice number was already used for this vendor."]);
    expect(said()).toMatchObject({ kind: "refused", title: "Not saved yet" });
    await type("Invoice number", "INV-2");
    expect(alerts()).toEqual([]);
  });
});

describe("department, category and links", () => {
  it("fills in the only department", async () => {
    env.w = workspace({ role: "member" });
    await show();
    expect(valueOf("Department")).toBe("Site operations");
  });

  it("says whom to ask when there is no department or no category", async () => {
    env.w = workspace({ role: "member", departmentId: "" }, { expenseCategories: [] });
    await show();
    expect(alerts()).toEqual(["You are not in a department. Ask an admin.", "Ask your finance team to add a category."]);
  });

  it("offers only active categories, and the project and task of the department", async () => {
    await show();
    await fillIn();
    await press("Category");
    expect(find("Old")).toBeUndefined();
    await press("Close");
    await press("More details");
    await press("Project");
    expect(find("Other")).toBeUndefined();
    await press("No project");
    await press("Task");
    await press("Check formwork");
    expect(find("Project, Phoenix Tower")).toBeTruthy();
    await type("What is it for?", "Yearly training");
    expect(find("More details, 3 of 3 filled")).toBeTruthy();
    await press("Save draft");
    expect(sent("POST", "/expenses")[0]).toMatchObject({ projectId: "p1", taskId: "t1", description: "Yearly training" });
  });

  it("takes the currency from the company", async () => {
    env.w = workspace({}, { company: { id: "c", timezone: "UTC", currency: "EUR" } });
    await show();
    expect(find("Amount in EUR")).toBeTruthy();
  });
});

describe("the receipt", () => {
  it("stays on the phone until the draft is saved", async () => {
    await show();
    await press("Take photo");
    expect(host.textContent).toContain("Receipt photo added");
    expect(host.textContent).toContain("1 photo, 2");
    expect(host.textContent).not.toContain("I have no receipt");
    expect(env.append).not.toHaveBeenCalled();
    await press("Remove Receipt, photo 1");
    expect(host.textContent).toContain("Add the receipt");
  });

  it("stays a draft when the upload fails, and Try again sends the same expense", async () => {
    env.append.mockRejectedValueOnce(new Error("Network request failed"));
    await show();
    await fillIn();
    await press("Take photo");
    await press("Check and send");
    await press("Send for approval");
    expect(said()).toMatchObject({ kind: "failed", title: "Saved as a draft", detail: "The receipt is not uploaded yet." });
    expect(host.textContent).toContain("Saved as a draft. The receipt is not uploaded yet.");
    expect(sent("POST", "/transition")).toEqual([]);
    expect(env.router.back).not.toHaveBeenCalled();

    await press("Try again, upload the receipt");
    expect(sent("POST", "/expenses")).toHaveLength(1);
    expect(sent("POST", "/transition")).toEqual([{ version: 2, action: "submit", note: "", overrideReason: "" }]);
    expect(said()).toMatchObject({ kind: "done", title: "Expense sent" });
  });

  it("opens the settings when the camera is off", async () => {
    env.permission.mockResolvedValue({ granted: false });
    await show();
    await press("Take photo");
    expect(host.textContent).toContain("The camera is off for this app");
  });
});

describe("correcting", () => {
  beforeEach(() => {
    stored.e9 = {
      id: "e9", title: "Gloves", vendor: "SafeWorks", invoiceNumber: "", expenseDate: "2026-12-20", amountMinor: 90000,
      departmentId: "d1", categoryId: "k1", description: "", receiptExceptionReason: "", projectId: "", taskId: "",
      status: "rejected", reviewNote: "Please add the size.", version: 5, currency: "INR", createdBy: "me", receipts: [],
    };
  });

  it("opens with the saved values and the reason, and changes the same expense", async () => {
    await show("e9");
    expect(find("Correct expense")).toBeTruthy();
    expect(host.textContent).toContain("This expense was rejected. Please add the size.");
    expect(valueOf("Amount in rupees")).toBe("900.00");
    expect(env.held).toBe(false);
    await type("What was purchased?", "Gloves, size 9");
    await press("Check and send");
    await press("Send for approval");
    expect(sent("POST", "/expenses")).toEqual([]);
    expect(sent("PATCH")[0]).toMatchObject({ title: "Gloves, size 9", version: 5 });
    expect(stored.e9).toMatchObject({ status: "submitted", version: 7 });
  });

  it("asks to load it again when it was changed meanwhile", async () => {
    await show("e9");
    Object.assign(stored.e9, { title: "Boots", version: 6 });
    env.client.request.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "changed"));
    await type("Vendor", "Other");
    await press("Save changes");
    expect(said()).toMatchObject({ kind: "failed", title: "Someone changed this expense" });
    await act(async () => said().action!.onPress());
    expect(valueOf("What was purchased?")).toBe("Boots");
    expect(valueOf("Vendor")).toBe("SafeWorks");
  });

  it("does not open the expense of another person, or one that was sent", async () => {
    stored.e9.createdBy = "dev";
    await show("e9");
    expect(host.textContent).toContain("You cannot correct this expense");
  });

  it("shows nothing of an expense that is gone", async () => {
    env.client.request.mockRejectedValue(new NativeApiError(404, "not_found", "expense not found"));
    await show("e9");
    expect(host.textContent).toContain("Expense not available");
  });
});

describe("leaving and access", () => {
  it("asks first when something was typed", async () => {
    await show();
    expect(env.held).toBe(false);
    await type("Vendor", "SafeWorks");
    expect(env.held).toBe(true);
    const repeat = vi.fn();
    await act(async () => env.leave({ repeat }));
    expect(find("Sheet Leave this form?")).toBeTruthy();
    expect(repeat).not.toHaveBeenCalled();
    await press("Leave");
    expect(repeat).toHaveBeenCalledOnce();
    expect(keptForms.unsaved).toBe(false);
  });

  it("asks also when there is only a photo", async () => {
    await show();
    await press("Take photo");
    expect(env.held).toBe(true);
  });

  it("keeps the form while the camera has the screen", async () => {
    await show();
    await type("Vendor", "SafeWorks");
    const { work } = env.w;
    env.w = { ...env.w, work: null, foreground: false };
    await show();
    env.w = { ...env.w, work: { ...work, readBasis: "two" }, foreground: true };
    await show();
    expect(valueOf("Vendor")).toBe("SafeWorks");
  });

  it("forgets the values and the photo when the access ended", async () => {
    await show();
    await type("Vendor", "SafeWorks");
    await press("Take photo");
    keptForms.clear();
    await act(async () => clearExpenseRounds());
    env.w = { ...env.w, policyEpoch: 2 };
    await show();
    expect(valueOf("Vendor")).toBe("");
    expect(host.textContent).toContain("Add the receipt");
  });

  it.each([
    ["a viewer", workspace({ role: "viewer" })],
    ["a person without finance", workspace({}, { financeScope: "none" })],
  ])("has no form for %s", async (_who, w) => {
    env.w = w;
    await show();
    expect(host.textContent).toContain("You cannot send expenses");
    expect(find("Take photo")).toBeUndefined();
  });
});

it("has the same words and buttons with text at 200 percent", async () => {
  env.large = true;
  await show();
  await fillIn();
  await press("Check and send");
  for (const label of ["Take photo", "Choose file", "Change something", "Send for approval", "Category, Training"])
    expect(find(label)).toBeTruthy();
});
