// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import Intake from "./Intake";
import { clearAllDrafts } from "./conversationDrafts";
const env = vi.hoisted(() => ({
  zone: "Asia/Kolkata",
  request: vi.fn(),
  setError: vi.fn(),
  role: "admin",
  change: (_v: any) => {},
}));
const form = vi.hoisted(() => ({ typed: vi.fn(), sent: vi.fn() }));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    form.typed(typed);
    return form.sent;
  },
}));
vi.mock("./client", () => ({
  client: { endpoint: "https://test", generation: 1, request: env.request },
}));
vi.mock("./Workspace", () => ({
  styles: {},
  useWorkspace: () => ({
    company: "c",
    session: { user: { id: "u" } },
    refresh: async () => {},
    setError: env.setError,
    work: {
      me: { role: env.role },
      people: [],
      departments: [],
      company: { timezone: env.zone },
    },
  }),
}));
vi.mock("./PersonPicker", () => ({ default: () => null }));
vi.mock("./DeadlinePicker", () => ({
  default: (p: any) => {
    env.change = p.onChange;
    return createElement("span", {}, p.date + " " + p.time);
  },
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children, accessibilityRole }: any) =>
    createElement("span", { role: accessibilityRole }, children),
  TextInput: () => null,
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
}));
afterEach(() => {
  clearAllDrafts();
  env.request.mockReset();
  env.setError.mockReset();
  env.role = "admin";
});
it.each([
  {
    zone: "Asia/Kolkata",
    date: "2026-10-12",
    time: "16:00",
    expected: "2026-10-12T10:30:00.000Z",
  },
  {
    zone: "America/New_York",
    date: "2026-11-01",
    time: "01:30",
    expected: "2026-11-01T06:30:00.000Z",
  },
])(
  "submits company timed intake and explicit fold choice in $zone",
  async ({ zone, date, time, expected }) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    env.zone = zone;
    let submitted: any = null;
    env.request.mockImplementation(async (path, _method, body) => {
      if (path.endsWith("/assign")) {
        submitted = body;
        return { task: { id: "t" } };
      }
      return {
        requests: [
          {
            id: "r",
            title: "Request",
            summary: "Brief",
            state: "open",
            version: 2,
            departmentId: "d",
          },
        ],
      };
    });
    const container = document.createElement("div");
    const root = createRoot(container);
    const click = async (label: string) =>
      act(async () => {
        const button = [...container.querySelectorAll("button")].find(
          (b) => b.textContent === label,
        )!;
        expect(button.disabled).toBe(false);
        button.click();
      });
    try {
      await act(async () => root.render(<Intake />));
      await click("Review intake action");
      await act(async () => env.change({ date, time }));
      if (zone === "America/New_York") await click("Use 01:30 AM GMT-5");
      await click("Assign through task workflow");
      expect(submitted.task).toMatchObject({
        dueDate: date,
        deadlineMode: "timed",
        dueAt: expected,
        dueTimezone: zone,
      });
    } finally {
      await act(async () => root.unmount());
    }
  },
);
it.each([
  { status: 404, kept: false },
  { status: 403, kept: false },
  { status: 503, kept: true },
])("after an assignment, a read with status $status keeps the list: $kept", async ({ status, kept }) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.zone = "Asia/Kolkata";
  form.sent.mockClear();
  let assigned = false;
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/assign")) {
      assigned = true;
      return { task: { id: "t" } };
    }
    if (assigned) throw Object.assign(new Error("Server answer"), { status });
    return { requests: [{ id: "r", title: "Request", summary: "Private brief", state: "open", version: 2, departmentId: "d" }] };
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  const click = async (label: string) =>
    act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
  try {
    await act(async () => root.render(<Intake />));
    await click("Review intake action");
    expect(form.typed).toHaveBeenLastCalledWith(false);
    await act(async () => env.change({ date: "2026-10-12", time: "16:00" }));
    expect(form.typed).toHaveBeenLastCalledWith(true);
    await click("Assign through task workflow");
    expect(form.sent).toHaveBeenCalledOnce();
    expect(form.typed).toHaveBeenLastCalledWith(false);
    expect(container.textContent!.includes("Private brief")).toBe(kept);
    expect(container.textContent!.includes("This is not available any more.")).toBe(!kept);
  } finally {
    await act(async () => root.unmount());
  }
});
it("refuses an intake commitment in a company DST gap", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.zone = "America/New_York";
  env.request.mockResolvedValue({
    requests: [
      {
        id: "r",
        title: "Request",
        summary: "Brief",
        state: "open",
        version: 2,
      },
    ],
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Intake />));
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((b) => b.textContent === "Review intake action")!
        .click(),
    );
    await act(async () => env.change({ date: "2026-03-08", time: "02:30" }));
    const assign = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Assign through task workflow",
    )!;
    expect(assign.disabled).toBe(true);
    expect(container.textContent).toContain("does not exist");
  } finally {
    await act(async () => root.unmount());
  }
});

it("keeps a deep-linked request read-only for a viewer", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.role = "viewer";
  env.request.mockResolvedValue({
    request: { id: "r", title: "Visible intake", summary: "Brief", state: "open", version: 1 },
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Intake initialId="r" />));
    expect(host.textContent).toContain("Visible intake");
    expect(host.textContent).not.toContain("Resolve after task acceptance");
    expect(host.textContent).not.toContain("Cancel with reason");
    expect(env.request).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
  }
});
it("loads an exact published intake outside the first list page", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.request.mockResolvedValue({
    request: {
      id: "outside-first-100",
      title: "Exact published request",
      summary: "Published only",
      state: "open",
      version: 7,
      departmentId: "",
    },
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(<Intake initialId="outside-first-100" />),
    );
    expect(env.request).toHaveBeenCalledWith(
      "/companies/c/communication/requests/outside-first-100",
    );
    expect(host.textContent).toContain("Exact published request");
    expect(host.textContent).toContain("version 7");
  } finally {
    await act(async () => root.unmount());
  }
});
