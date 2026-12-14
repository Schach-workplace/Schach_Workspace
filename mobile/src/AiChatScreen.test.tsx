// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AiChatScreen from "./AiChatScreen";
import { companyNetworkMessage, NativeApiError } from "./client";

const fixture = vi.hoisted(() => ({
  request: vi.fn(),
  replace: vi.fn(),
  connected: true,
  networkListener: undefined as ((state: { isConnected: boolean }) => void) | undefined,
  work: { people: [{ id: "dev", name: "Dev Kulkarni", active: true }] },
}));
vi.mock("./client", () => ({
  client: { requestReportQuestion: fixture.request },
  companyNetworkMessage: "Could not reach Workspace. Check Wi-Fi or mobile data, then try again.",
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-network", () => ({
  getNetworkStateAsync: async () => ({ isConnected: fixture.connected }),
  addNetworkStateListener: (listener: typeof fixture.networkListener) => {
    fixture.networkListener = listener;
    return { remove: () => { fixture.networkListener = undefined; } };
  },
}));
vi.mock("expo-router", () => ({ router: { replace: fixture.replace } }));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    company: "demo",
    work: fixture.work,
    foreground: true,
    session: { user: { id: "actor" } },
  }),
  Page: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./KeyboardFrame", () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./execution", () => ({
  useExecutionRead: (_path: string, enabled: boolean) => ({
    data: enabled
      ? { projects: [{ id: "close", name: "October financial close" }] }
      : undefined,
  }),
}));
vi.mock("./ReportControls", () => ({
  ReportChoice: ({
    label,
    value,
    options,
    onChange,
  }: {
    label: string;
    value: string;
    options: { id: string; name: string }[];
    onChange: (value: string) => void;
  }) => (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.name}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({
    title,
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    title: string;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button
      aria-label={accessibilityLabel ?? title}
      disabled={disabled}
      onClick={onPress}
    >
      {title}
    </button>
  ),
  Sheet: ({ title, children }: { title: string; children: ReactNode }) => (
    <section aria-label={title}>{children}</section>
  ),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Keyboard: { dismiss: vi.fn() },
  Pressable: ({
    children,
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    children: ReactNode;
    accessibilityLabel: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  View: ({ children, testID }: { children: ReactNode; testID?: string }) =>
    createElement("div", { "data-testid": testID }, children),
  Text: ({ children }: { children: ReactNode }) =>
    createElement("span", {}, children),
  ScrollView: ({ children }: { children: ReactNode }) =>
    createElement("div", {}, children),
  TextInput: ({
    value,
    editable,
    accessibilityLabel,
    onChangeText,
  }: {
    value: string;
    editable: boolean;
    accessibilityLabel: string;
    onChangeText: (text: string) => void;
  }) => (
    <textarea
      value={value}
      aria-label={accessibilityLabel}
      disabled={!editable}
      onInput={(event) => onChangeText(event.currentTarget.value)}
    />
  ),
}));
vi.mock("./ReportQuestionResultView", () => ({
  ReportQuestionResultView: ({
    onOpenTask,
  }: {
    onOpenTask: (id: string) => void;
  }) => <button onClick={() => onOpenTask("receivables")}>Open task</button>,
}));

let node: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const capability = { workspaceChat: true, projectChat: true };
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  fixture.request.mockReset();
  fixture.replace.mockReset();
  fixture.connected = true;
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
  node.remove();
});
async function press(label: string) {
  const button = [...node.querySelectorAll("button")].find(
    (item) =>
      item.getAttribute("aria-label") === label || item.textContent === label,
  );
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}
async function question(text: string) {
  const input = node.querySelector("textarea")!;
  await act(async () => {
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function scope(id: string) {
  await act(async () => {
    const select = node.querySelector("select")!;
    select.value = id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("asks a project-scoped question with a verified mention and opens a task source", async () => {
  fixture.request.mockImplementation(async (_company, endpoint) => {
    if (endpoint.endsWith("/capabilities")) return capability;
    if (endpoint === "/reports/questions") return { intent: "task_detail" };
    return {
      state: "answered",
      answer: "Dev has one visible task in progress.",
      context: "scoped-cursor",
      sources: [
        {
          taskId: "receivables",
          label: "SCH-1005 · Reconcile October receivables",
          detail: "In progress",
        },
      ],
    };
  });
  await act(async () =>
    root.render(<AiChatScreen initialProject="close" onClose={vi.fn()} />),
  );
  await question("What is @dev");
  await press("Mention Dev Kulkarni");
  await question("What is @Dev Kulkarni working on?");
  await press("Ask");
  expect(fixture.request).toHaveBeenCalledWith(
    "demo",
    "/projects/close/chat",
    "POST",
    { question: "What is @Dev Kulkarni working on?", personId: "dev" },
    expect.any(AbortSignal),
  );
  expect(node.textContent).toContain("one visible task");
  await question("Which ones?");
  await press("Ask");
  expect(fixture.request).toHaveBeenCalledWith(
    "demo",
    "/projects/close/chat",
    "POST",
    { question: "Which ones?", context: "scoped-cursor" },
    expect.any(AbortSignal),
  );
  await press("SCH-1005 · Reconcile October receivables");
  expect(fixture.request).toHaveBeenCalledWith(
    "demo",
    "/reports/questions",
    "POST",
    { intent: "task_detail", filters: { taskId: "receivables" } },
    expect.any(AbortSignal),
  );
  await press("Open task");
  expect(fixture.replace).toHaveBeenCalledWith({
    pathname: "/task/[id]",
    params: { id: "receivables", company: "demo" },
  });
});

it("cancels and clears the old turn on a project switch", async () => {
  let resolve = (_value: unknown) => {};
  let signal: AbortSignal | undefined;
  fixture.request.mockImplementation(
    (_company, endpoint, _method, _body, abort) => {
      if (endpoint.endsWith("/capabilities"))
        return Promise.resolve(capability);
      signal = abort;
      return new Promise((done) => {
        resolve = done;
      });
    },
  );
  await act(async () => root.render(<AiChatScreen onClose={vi.fn()} />));
  await press("Which tasks are overdue?");
  expect(node.textContent).toContain("Checking Workspace records");
  await scope("close");
  expect(signal?.aborted).toBe(true);
  await act(async () =>
    resolve({ state: "answered", answer: "Old scope answer" }),
  );
  expect(node.textContent).not.toContain("Old scope answer");
  expect(node.textContent).toContain("Who is working on this project?");
});

it("brings up an unavailable state for a server without AI Chat", async () => {
  fixture.request.mockResolvedValue({
    workspaceChat: false,
    projectChat: false,
  });
  await act(async () => root.render(<AiChatScreen onClose={vi.fn()} />));
  expect(node.textContent).toContain("AI Chat is unavailable");
  expect(node.querySelector("textarea")).toBeNull();
});

it("restores the question after stopping a slow request", async () => {
  let signal: AbortSignal | undefined;
  fixture.request.mockImplementation(
    (_company, endpoint, _method, _body, abort) => {
      if (endpoint.endsWith("/capabilities"))
        return Promise.resolve(capability);
      signal = abort;
      return new Promise(() => {});
    },
  );
  await act(async () => root.render(<AiChatScreen onClose={vi.fn()} />));
  await question("Read current workload.");
  await press("Ask");
  await press("Stop");
  expect(signal?.aborted).toBe(true);
  expect(node.querySelector("textarea")?.value).toBe("Read current workload.");
});

it("explains that the device is offline, keeps the draft editable, and allows retry after reconnection", async () => {
  fixture.request.mockImplementation(async (_company, endpoint) =>
    endpoint.endsWith("/capabilities") ? capability : { state: "answered", answer: "Workspace is reachable." },
  );
  const onClose = vi.fn();
  const render = () => act(async () => root.render(<AiChatScreen onClose={onClose} />));
  await render();
  await question("Which tasks are overdue?");
  fixture.connected = false;
  await act(async () => fixture.networkListener?.({ isConnected: false }));
  const composer = node.querySelector('[data-testid="ai-chat-composer"]')!;
  expect(composer.textContent).toContain("Turn on Wi-Fi or mobile data");
  expect(composer.querySelector("textarea")?.disabled).toBe(false);
  await press("Ask");
  await press("Which tasks are overdue?");
  expect(fixture.request.mock.calls.some((args) => args[2] === "POST")).toBe(false);
  fixture.connected = true;
  await act(async () => fixture.networkListener?.({ isConnected: true }));
  expect(composer.textContent).not.toContain("Turn on Wi-Fi or mobile data");
  expect(composer.querySelector("textarea")?.value).toBe("Which tasks are overdue?");
  await press("Ask");
  expect(node.textContent).toContain("Workspace is reachable.");
});

it("shows a transport failure beside the composer and retries the same person-scoped question", async () => {
  let attempts = 0;
  fixture.request.mockImplementation(async (_company, endpoint) => {
    if (endpoint.endsWith("/capabilities")) return capability;
    if (++attempts === 1) throw new NativeApiError(0, "network", companyNetworkMessage);
    return { state: "answered", answer: "Retry succeeded." };
  });
  await act(async () => root.render(<AiChatScreen onClose={vi.fn()} />));
  await question("What is @dev");
  await press("Mention Dev Kulkarni");
  await question("What is @Dev Kulkarni working on?");
  await press("Ask");
  const composer = node.querySelector('[data-testid="ai-chat-composer"]')!;
  expect(composer.textContent).toContain(companyNetworkMessage);
  expect(composer.querySelector("textarea")?.value).toBe("What is @Dev Kulkarni working on?");
  await press("Ask");
  expect(fixture.request).toHaveBeenLastCalledWith("demo", "/chat", "POST", {
    question: "What is @Dev Kulkarni working on?", personId: "dev",
  }, expect.any(AbortSignal));
  expect(node.textContent).toContain("Retry succeeded.");
  expect(composer.textContent).not.toContain(companyNetworkMessage);
});
