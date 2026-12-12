// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WorkRequestsScreen from "./WorkRequestsScreen";

const env = vi.hoisted(() => ({ request: vi.fn(), company: "c1" }));
vi.mock("./client", () => ({
  client: { request: env.request },
  NativeApiError: class extends Error {},
}));
vi.mock("expo-router", () => ({ router: { back: vi.fn() } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("@react-native-community/datetimepicker", () => ({
  default: () => null,
}));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    company: env.company,
    foreground: true,
    session: { user: { id: "viewer" } },
    work: {
      company: { timezone: "Asia/Kolkata" },
      me: { role: "head", departmentId: "tech" },
      departments: [
        { id: "ops", name: "Operations" },
        { id: "tech", name: "Tech" },
      ],
    },
  }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled, busy }: any) =>
    createElement(
      "button",
      { onClick: onPress, disabled: disabled || busy },
      title,
    ),
  Sheet: ({ children, title }: any) =>
    createElement("section", { "aria-label": title }, children),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  StyleSheet: { create: (value: unknown) => value },
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      onInput: (e: any) => onChangeText(e.target.value),
    }),
}));

const request = {
  id: "w1",
  requestedByName: "Planner",
  fromDepartmentName: "Operations",
  departmentId: "tech",
  departmentName: "Tech",
  title: "Fix the export",
  details: "",
  neededBy: "2099-01-10",
  state: "open",
  version: 3,
  assigneeName: "",
  taskStatus: "",
  committedStart: "",
  committedDue: "",
  commitNote: "",
  declineReason: "",
  canTriage: true,
  laterThanNeeded: false,
};
let root: ReturnType<typeof createRoot> | null = null;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.request.mockReset();
  env.company = "c1";
});

it("distinguishes loading from empty work and withholds a late result from another company", async () => {
  let finishFirst!: (result: unknown) => void;
  env.request.mockImplementation(async (path: string) =>
    path.includes("/c1/")
      ? new Promise((resolve) => {
          finishFirst = resolve;
        })
      : { mine: [], incoming: [], departments: [], pipelines: {} },
  );
  const c = document.createElement("div");
  root = createRoot(c);
  await act(async () => root!.render(createElement(WorkRequestsScreen)));
  expect(c.textContent).toContain("Loading team requests");
  expect(c.textContent).not.toContain("No requests from you yet");
  env.company = "c2";
  await act(async () => root!.render(createElement(WorkRequestsScreen)));
  expect(c.textContent).toContain("No requests from you yet");
  await act(async () => finishFirst({ mine: [request] }));
  expect(c.textContent).not.toContain(request.title);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

it("lets the receiving head pick from the pipeline and requires a reason when late", async () => {
  env.request.mockImplementation(async (_p: string, method?: string) =>
    method === "POST"
      ? { ok: true }
      : {
          incoming: [request],
          mine: [],
          pipelines: {
            tech: [
              {
                id: "e1",
                name: "Engineer",
                openTasks: 2,
                remainingHours: 0,
                capacityHours: 40,
                lastDue: "",
                overdue: 0,
              },
            ],
          },
        },
  );
  const c = document.createElement("div");
  root = createRoot(c);
  await act(async () => root!.render(createElement(WorkRequestsScreen)));
  const button = (label: string) =>
    [...c.querySelectorAll("button")].find((b) =>
      b.textContent!.startsWith(label),
    ) as HTMLButtonElement;
  const type = async (label: string, value: string) => {
    const i = c.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
    await act(async () => {
      i.value = value;
      i.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  expect(c.textContent).toContain("From Planner · Operations");
  await act(async () => button("Set timeline").click());
  await act(async () => button("Engineer").click());
  await type("Delivery date", "2099-02-01");
  expect(button("Commit timeline").disabled).toBe(true);
  await type("Timeline note", "Release freeze first.");
  expect(button("Commit timeline").disabled).toBe(false);
  await act(async () => button("Commit timeline").click());
  expect(env.request).toHaveBeenCalledWith(
    "/companies/c1/work-requests/w1/schedule",
    "POST",
    expect.objectContaining({
      expectedVersion: 3,
      assigneeId: "e1",
      dueDate: "2099-02-01",
      reason: "Release freeze first.",
    }),
  );
});
