// @vitest-environment happy-dom
// C-CHAT-28 (M7-T19): a person without the right does not see Expense. The way from the message to the work.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllDrafts, writeDraft } from "../../../conversationDrafts";
import { MessageProvider } from "../../../ui/Message";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { MessageToWorkScreen, type MessageToWorkScreenProps } from "./MessageToWorkScreen";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  push: vi.fn(),
  w: {
    company: "c",
    session: { user: { id: "u" } },
    refresh: async () => {},
    work: {
      me: { id: "u", role: "member", departmentId: "d" },
      financeScope: "personal",
      company: { id: "c", timezone: "Asia/Kolkata", currency: "INR" },
      people: [
        { id: "u", name: "Test Person", departmentId: "d", active: true, role: "member" },
        { id: "v", name: "Second Person", departmentId: "d", active: true, role: "head" },
      ],
      departments: [{ id: "d", name: "Site team" }],
      expenseCategories: [],
      tasks: [],
    },
  },
}));
vi.mock("../../../client", () => ({ client: { endpoint: "https://test", generation: 1, request: env.request } }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../execution", () => ({ useExecutionRead: () => ({}), useExecutionMutation: () => ({}) }));
vi.mock("./SplitTasks", () => ({ SplitTasks: () => null }));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { router: { push: env.push }, useFocusEffect: (fn: () => void) => useEffect(fn, [fn]) };
});
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: {
      isVisible: () => false,
      metrics: () => undefined,
      dismiss: () => {},
      addListener: () => ({ remove() {} }),
    },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      getRecommendedTimeoutMillis: async (time: number) => time,
      announceForAccessibility: () => {},
    },
  };
});

const conversation = { id: "room", kind: "group", title: "Site team", version: 3 } as Conversation;
const message = { id: "m", conversationId: "room", senderId: "v", body: "Send the drawings", revision: 1 } as Message;
const onBack = vi.fn();
let root: Root;
let host: HTMLElement;
const words = () => document.body.textContent ?? "";
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const kinds = () => [...(document.querySelector('[role="radiogroup"]')?.querySelectorAll('[role="radio"]') ?? [])].map((one) => one.textContent);
async function press(target: HTMLElement | null | undefined) {
  if (!target) throw new Error(`Nothing to press in ${words()}`);
  await act(async () => target.click());
}
const show = (props: Partial<MessageToWorkScreenProps> = {}) =>
  act(async () =>
    root.render(
      <MessageProvider>
        <MessageToWorkScreen conversation={conversation} message={message} onBack={onBack} {...props} />
      </MessageProvider>,
    ),
  );

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // Every look at the clock is one second later, so that no tap counts as a double tap
  let clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  Object.assign(env.w.work, { financeScope: "personal" });
  env.w.work.me.role = "member";
  env.request.mockImplementation(async (path: string) =>
    path.includes("/work-actions?")
      ? { actions: [] }
      : path.endsWith("/preview")
        ? { audienceUserIds: ["u", "v"], notice: "" }
        : { id: "r1" },
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.mocked(Date.now).mockRestore();
  host.remove();
  clearAllDrafts();
  env.request.mockReset();
  onBack.mockReset();
});

it("shows Expense only to a person who may make one", async () => {
  await show();
  expect(kinds()).toEqual(["Task", "Request", "Expense"]);
  env.w.work.financeScope = "none";
  await show({ first: "expense" });
  expect(kinds()).toEqual(["Task", "Request"]);
});

it("makes nothing for a viewer, in a closed chat and from a removed message", async () => {
  env.w.work.me.role = "viewer";
  await show();
  expect(words()).toContain("You cannot make work here");
  env.w.work.me.role = "member";
  await show({ conversation: { ...conversation, archived: true } });
  expect(words()).toContain("You cannot make work here");
  await show({ message: { ...message, removed: true } });
  expect(words()).toContain("This message was removed");
  expect(env.request).not.toHaveBeenCalled();
});

it("takes the title from the message and says what is missing", async () => {
  await show();
  expect((byId("work-title") as HTMLInputElement).value).toBe("Send the drawings");
  expect(byId("work-message")?.textContent).toContain("Message from Second Person");
  await press(byId("work-check"));
  expect(words()).toContain("Choose a deadline.");
  expect(env.request.mock.calls.some(([path]) => String(path).endsWith("/preview"))).toBe(false);
});

it("says that the message has a task already, and links that one", async () => {
  // The deadline that was chosen before the page was left
  writeDraft(
    {
      serverOrigin: "https://test", companyId: "c", userId: "u",
      conversationId: "room:task-conversion:m", threadRootId: "input:dueDate",
    },
    { body: JSON.stringify("2030-01-02") },
  );
  env.request.mockImplementation(async (path: string) =>
    path.includes("/work-actions?")
      ? { actions: [] }
      : path.endsWith("/preview")
        ? { outcome: "existing", existingTaskId: "t9", existingTaskTitle: "Send the plans", audienceUserIds: ["v"], notice: "" }
        : { id: "t9", outcome: "existing" },
  );
  await show();
  await press(byId("work-check"));
  const audience = byId("work-audience")?.textContent;
  expect(audience).toContain("Send the plans");
  expect(audience).toContain("No second task is made");
  expect(audience).toContain("Second Person");
  expect(audience).not.toContain("Test Person");
  expect(byId("work-create")?.textContent).toContain("Use this task");
  await press(document.querySelector<HTMLElement>('[role="checkbox"]'));
  await press(byId("work-create"));
  expect(words()).toContain("This message has a task already");
  expect(onBack).toHaveBeenCalledOnce();
});

it("sends only after the person saw who will read it, and only once", async () => {
  await show({ first: "request" });
  await press(byId("work-check"));
  expect(byId("work-audience")?.textContent).toContain("Test Person, Second Person");
  const sent = () => env.request.mock.calls.filter(([path]) => String(path).endsWith("/requests"));
  await press(byId("work-create"));
  expect(words()).toContain("Tick the box first");
  expect(sent()).toHaveLength(0);
  await press(document.querySelector<HTMLElement>('[role="checkbox"]'));
  await act(async () => {
    byId("work-create")?.click();
    byId("work-create")?.click();
  });
  expect(sent()).toHaveLength(1);
  expect(sent()[0][2]).toMatchObject({ anchorMessageId: "m", departmentId: "d", title: "Send the drawings" });
  expect(words()).toContain("Request sent");
  expect(onBack).toHaveBeenCalledOnce();
});
