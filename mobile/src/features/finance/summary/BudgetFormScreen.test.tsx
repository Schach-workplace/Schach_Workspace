// @vitest-environment happy-dom
// The forms of a budget and of a category: what is asked, what is sent, and every answer of the server.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keptForms } from "../../shell/keepForm";
import type { AppMessage } from "../../shell/messages";
import { BudgetFormScreen } from "./BudgetFormScreen";
import { CategoriesScreen } from "./CategoriesScreen";

const env = vi.hoisted(() => ({
  client: { generation: 1, request: vi.fn() },
  w: {} as any,
  say: vi.fn(),
  strip: null as { state: string } | null,
  router: { back: vi.fn(), canGoBack: () => true, dismissTo: vi.fn() },
  held: false,
  leave: (_options: { repeat: () => void }) => {},
}));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean, callback: typeof env.leave) => {
    env.held = held;
    env.leave = callback;
    return () => {};
  },
}));
vi.mock("../../../client", () => ({ client: env.client }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ children, floating, strip }: Record<string, ReactNode>) => (
    <main>
      {children}
      {floating}
      <footer>{strip}</footer>
    </main>
  ),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, onClose, children, actions, error }: {
    open: boolean; title: string; onClose: () => void; children?: ReactNode; actions?: ReactNode; error?: string;
  }) =>
    open ? (
      <section role="dialog" aria-label={`Sheet ${title}`}>
        <button aria-label={`Close ${title}`} onClick={onClose} />
        {children}
        {error}
        {actions}
      </section>
    ) : null,
}));
vi.mock("../../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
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
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const active = {
  id: "b1",
  name: "Site 2026",
  departmentId: "d1",
  currency: "INR",
  amountMinor: 100_000,
  startDate: "2026-04-01",
  endDate: "2027-03-31",
  status: "active",
  notes: "",
  version: 3,
};
const travel = { id: "k1", name: "Travel", color: "#123456", active: true, receiptRequired: true, version: 2 }; // check-ui-ok: a colour of the test, not of a screen
const refusal = (status: number, message = "") => Object.assign(new Error(message), { status });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  env.client.generation = 1;
  env.client.request.mockReset().mockResolvedValue({ id: "new" });
  env.strip = null;
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    work: {
      me: { id: "me", role: "finance", departmentId: "d1" },
      company: { id: "c", currency: "INR", timezone: "Asia/Kolkata", fiscalYearStartMonth: 4 },
      departments: [{ id: "d1", name: "Site" }, { id: "d2", name: "Design" }],
      budgets: [active],
      expenseCategories: [travel, { id: "k2", name: "Old", active: false, receiptRequired: false, version: 1 }],
      expenses: [],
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
  keptForms.clear();
});

const show = (page: ReactNode) => act(async () => root.render(page));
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
const note = () => host.querySelector("footer")!.textContent;
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;
const fillIn = async () => {
  await type("Name", "Winter");
  await press("Today");
  // The second group: the last day
  await act(async () => {
    const groups = [...host.querySelectorAll<HTMLElement>('[role="radiogroup"]')];
    const ends = groups.find((one) => one.getAttribute("aria-label")?.startsWith("Ends"))!;
    ends.querySelector<HTMLElement>('[aria-label^="In a week"]')!.click();
  });
  await type("Amount in rupees", "5000");
};

describe("a budget", () => {
  it("says what is missing, then sends a new one", async () => {
    await show(<BudgetFormScreen />);
    expect(note()).toContain("Name is missing");
    await press("Save budget");
    expect(said()).toMatchObject({ kind: "missing", title: "Name is missing" });
    expect(env.client.request).not.toHaveBeenCalled();
    await fillIn();
    await press("Draft");
    expect(note()).toContain("Ready to save");
    expect(env.held).toBe(true);
    await press("Save budget");
    expect(env.client.request).toHaveBeenCalledExactlyOnceWith("/companies/c/budgets", "POST", {
      name: "Winter",
      departmentId: "d1",
      startDate: "2026-12-24",
      endDate: "2026-12-31",
      amountMinor: 500_000,
      status: "draft",
      notes: "",
    });
    expect(said()).toMatchObject({ kind: "done", title: "Budget saved" });
    expect(env.router.back).toHaveBeenCalledOnce();
    expect(env.w.refresh).toHaveBeenCalledWith("finance");
    expect(keptForms.unsaved).toBe(false);
  });

  it("closes a budget only with a reason. The department and the days are fixed", async () => {
    await show(<BudgetFormScreen budgetId="b1" />);
    expect(find("Starts")).toBeUndefined();
    await press("Closed");
    expect(note()).toContain("Reason is missing");
    await type("Why do you change it?", "The site is finished");
    await press("Save budget");
    expect(env.client.request.mock.calls[0]).toEqual([
      "/companies/c/budgets/b1",
      "PATCH",
      expect.objectContaining({ status: "closed", reason: "The site is finished", version: 3 }),
    ]);
    expect(said()).toMatchObject({ title: "Budget closed" });
  });

  it("shows a refusal at its field, and keeps what was typed", async () => {
    env.client.request.mockRejectedValueOnce(refusal(400, "This department already has an overlapping budget period."));
    await show(<BudgetFormScreen />);
    await fillIn();
    await press("Save budget");
    expect(said()).toMatchObject({ kind: "refused", title: "Not saved yet" });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("already has a budget for these days");
    expect((find("Name") as HTMLInputElement).value).toBe("Winter");
    expect(env.router.back).not.toHaveBeenCalled();
  });

  it("looks first after a lost answer, and does not send twice", async () => {
    env.client.request.mockRejectedValueOnce(refusal(0));
    await show(<BudgetFormScreen />);
    await fillIn();
    await press("Save budget");
    expect(said()).toMatchObject({ kind: "failed", title: "We do not know if the budget was saved" });
    env.client.request.mockResolvedValueOnce({
      budgets: [{ ...active, name: "Winter", startDate: "2026-12-24", endDate: "2026-12-31", amountMinor: 500_000 }],
      expenseCategories: [],
    });
    await press("Try again");
    expect(env.client.request.mock.calls.map(([path, method]) => [path, method])).toEqual([
      ["/companies/c/budgets", "POST"],
      ["/companies/c/bootstrap", undefined],
    ]);
    expect(said()).toMatchObject({ kind: "done" });
  });

  it("loads the budget again when somebody changed it", async () => {
    env.client.request.mockRejectedValueOnce(refusal(409));
    await show(<BudgetFormScreen budgetId="b1" />);
    await type("Name", "Mine");
    await press("Save budget");
    expect(said()).toMatchObject({ kind: "failed", title: "Someone changed this budget" });
    env.w = { ...env.w, work: { ...env.w.work, budgets: [{ ...active, name: "Theirs", version: 4 }] } };
    await act(async () => said().action!.onPress());
    expect((find("Name") as HTMLInputElement).value).toBe("Theirs");
  });

  it("sends nothing without internet, and asks before it closes", async () => {
    env.strip = { state: "off" };
    await show(<BudgetFormScreen budgetId="b1" />);
    await type("Name", "Other");
    await press("Save budget");
    expect(said()).toMatchObject({ kind: "failed", title: "Not saved yet" });
    expect(env.client.request).not.toHaveBeenCalled();
    const repeat = vi.fn();
    await act(async () => env.leave({ repeat }));
    await press("Leave");
    expect(repeat).toHaveBeenCalledOnce();
    expect(keptForms.unsaved).toBe(false);
  });

  it("is closed for people without the right", async () => {
    env.w.work.me.role = "head";
    await show(<BudgetFormScreen budgetId="b1" />);
    expect(host.textContent).toContain("You cannot change budgets");
    expect(find("Name")).toBeUndefined();
  });
});

describe("categories", () => {
  it("lists them with words, and adds one", async () => {
    await show(<CategoriesScreen />);
    expect(find("Travel, Needs a receipt")).toBeTruthy();
    expect(find("Old, Needs no receipt, Not used any more")).toBeTruthy();
    await press("New category");
    await press("Save category");
    expect(said()).toMatchObject({ kind: "missing", title: "Name is missing" });
    await type("Name", "Tools");
    await press("Teal");
    await press("Needs a receipt"); // it is on in a new one
    await press("Save category");
    expect(env.client.request).toHaveBeenCalledExactlyOnceWith("/companies/c/expense-categories", "POST", {
      name: "Tools",
      color: "#14B8A6", // check-ui-ok: a colour of the test, not of a screen
      active: true,
      receiptRequired: false,
    });
    expect(said()).toMatchObject({ kind: "done", title: "Category saved" });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("switches one off, and keeps a colour that is not in the list", async () => {
    await show(<CategoriesScreen />);
    await press("Travel");
    expect(find("Colour now")?.getAttribute("aria-checked")).toBe("true");
    await press("Can be used");
    await press("Save category");
    expect(env.client.request.mock.calls[0]).toEqual([
      "/companies/c/expense-categories/k1",
      "PATCH",
      { name: "Travel", color: "#123456", active: false, receiptRequired: true, version: 2 }, // check-ui-ok: a colour of the test, not of a screen
    ]);
  });

  it("says that the name is used already, and asks before it closes", async () => {
    env.client.request.mockRejectedValueOnce(refusal(400, "That expense category already exists, including archived."));
    await show(<CategoriesScreen />);
    await press("Travel");
    await type("Name", "Old");
    await press("Save category");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("already a category with this name");
    await press("Close Change category");
    await press("Leave");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(keptForms.unsaved).toBe(false);
  });

  it("is closed for people without the right", async () => {
    env.w.work.me.role = "member";
    await show(<CategoriesScreen />);
    expect(host.textContent).toContain("You cannot change categories");
    expect(find("New category")).toBeUndefined();
  });
});
