// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WorkRequestsScreen from "./WorkRequestsScreen";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./client", () => ({ client: { request: env.request } }));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    company: "c1",
    work: {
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
  Action: ({ title, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
  Sheet: ({ children, title }: any) =>
    createElement("section", { "aria-label": title }, children),
}));
vi.mock("react-native", () => ({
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
